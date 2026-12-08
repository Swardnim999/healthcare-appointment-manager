import prisma from "../utils/db.js";
import { sendEmailDetailed } from "./email.js";
import { deleteCalendarEventDetailed } from "./calendar.js";
import { formatDoctorDisplayName } from "../utils/formatters.js";
import { createNotificationOnce, NotificationType } from "./notifications.js";
import { formatClinicDateTime, getClinicDayBoundsUtc, isValidCalendarDateStr } from "../utils/timezone.js";
import { withDoctorLockTransaction } from "../utils/locking.js";

/**
 * Shared core machinery for applying operational doctor leave:
 * 1. Acquires per-doctor PostgreSQL row lock in a single transaction
 * 2. Upserts DoctorLeave (and conditionally approves DoctorLeaveRequest if provided)
 * 3. Conditionally transitions conflicting BOOKED and HELD appointments to CANCELLED_BY_LEAVE
 * 4. Strictly after commit: cleans up Google Calendar events, sends emails, and emits idempotent notifications
 */
export async function applyDoctorLeave({ doctorId, date, reason, leaveRequestId = null, reviewedById = null }) {
  if (!doctorId || !date) {
    throw new Error("doctorId and date are required to apply doctor leave");
  }

  if (!isValidCalendarDateStr(date)) {
    const error = new Error("Invalid calendar date. Must be YYYY-MM-DD");
    error.statusCode = 400;
    throw error;
  }

  const { dayStart, dayEnd } = getClinicDayBoundsUtc(date);

  let txResult;
  try {
    txResult = await withDoctorLockTransaction([doctorId], async (tx) => {
      const doctor = await tx.doctorProfile.findUnique({
        where: { id: doctorId },
        include: { user: true },
      });
      if (!doctor) {
        const error = new Error("Doctor profile not found");
        error.statusCode = 404;
        throw error;
      }

      if (leaveRequestId) {
        const leaveReq = await tx.doctorLeaveRequest.findUnique({
          where: { id: leaveRequestId },
        });
        if (!leaveReq) {
          const error = new Error("Leave request not found");
          error.statusCode = 404;
          throw error;
        }
        if (leaveReq.status !== "REQUESTED") {
          const error = new Error(`Cannot approve leave request in '${leaveReq.status}' status`);
          error.statusCode = 400;
          throw error;
        }
      }

      const leave = await tx.doctorLeave.upsert({
        where: { doctorId_date: { doctorId, date } },
        update: { reason },
        create: { doctorId, date, reason },
      });

      // Capture affected BOOKED appointments and transition them conditionally under the lock
      const affected = await tx.appointment.findMany({
        where: { doctorId, status: "BOOKED", slotStart: { gte: dayStart, lte: dayEnd } },
        include: { patient: true },
      });

      let cancelledBookedCount = 0;
      if (affected.length > 0) {
        const bookedUpdate = await tx.appointment.updateMany({
          where: {
            id: { in: affected.map((a) => a.id) },
            doctorId,
            status: "BOOKED",
          },
          data: { status: "CANCELLED_BY_LEAVE" },
        });
        cancelledBookedCount = bookedUpdate.count;
      }

      // Conditionally invalidate any HELD appointments on that date (never touching BOOKED/COMPLETED/CANCELLED)
      const heldUpdate = await tx.appointment.updateMany({
        where: { doctorId, status: "HELD", slotStart: { gte: dayStart, lte: dayEnd } },
        data: { status: "CANCELLED_BY_LEAVE", holdExpiresAt: null },
      });

      let updatedRequest = null;
      if (leaveRequestId) {
        const reqClaim = await tx.doctorLeaveRequest.updateMany({
          where: { id: leaveRequestId, status: "REQUESTED" },
          data: {
            status: "APPROVED",
            reviewedAt: new Date(),
            reviewedById,
          },
        });
        if (reqClaim.count === 0) {
          const error = new Error("Leave request is no longer in REQUESTED status");
          error.statusCode = 400;
          throw error;
        }
        updatedRequest = await tx.doctorLeaveRequest.findUnique({
          where: { id: leaveRequestId },
          include: {
            doctor: { include: { user: { select: { id: true, name: true, email: true } } } },
            reviewedBy: { select: { id: true, name: true, email: true } },
          },
        });
      }

      return {
        doctor,
        leave,
        affected,
        cancelledBookedCount,
        invalidatedHolds: heldUpdate.count,
        updatedRequest,
      };
    });
  } catch (err) {
    if (err.message === "DOCTOR_NOT_FOUND") {
      const error = new Error("Doctor profile not found");
      error.statusCode = 404;
      throw error;
    }
    throw err;
  }

  // External side effects run ONLY after the atomic lock transaction commits
  const { doctor, leave, affected, cancelledBookedCount, invalidatedHolds, updatedRequest } = txResult;
  const doctorDisplayName = formatDoctorDisplayName(doctor.user?.name || "Doctor");
  let emailAcceptedCount = 0;
  let emailRetryQueuedCount = 0;
  let emailFailedCount = 0;
  let calendarSyncedCount = 0;
  let calendarNotConnectedCount = 0;
  let calendarFailedCount = 0;

  const BATCH_SIZE = 5;
  for (let i = 0; i < affected.length; i += BATCH_SIZE) {
    const batch = affected.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (appt) => {
        try {
          const pCal = await deleteCalendarEventDetailed(appt.patientId, appt.patientCalendarEventId);
          if (pCal.status === "SYNCHRONIZED") calendarSyncedCount += 1;
          else if (pCal.status === "FAILED") calendarFailedCount += 1;
          else calendarNotConnectedCount += 1;
        } catch (err) {
          calendarFailedCount += 1;
          console.error("[leave] Failed to delete patient calendar event:", err.message);
        }

        try {
          const dCal = await deleteCalendarEventDetailed(doctor.userId, appt.doctorCalendarEventId);
          if (dCal.status === "SYNCHRONIZED") calendarSyncedCount += 1;
          else if (dCal.status === "FAILED") calendarFailedCount += 1;
          else calendarNotConnectedCount += 1;
        } catch (err) {
          calendarFailedCount += 1;
          console.error("[leave] Failed to delete doctor calendar event:", err.message);
        }

        const formattedSlot = formatClinicDateTime(appt.slotStart);
        try {
          const emailOutcome = await sendEmailDetailed({
            to: appt.patient.email,
            subject: "Your Appointment Has Been Cancelled (Doctor Unavailable)",
            text: `We're sorry — ${doctorDisplayName} is unavailable on ${date}${reason ? ` (${reason})` : ""}. Your appointment scheduled for ${formattedSlot} has been cancelled. Please rebook another slot at your convenience.`,
            type: "LEAVE_CANCELLATION",
            appointmentId: appt.id,
          });
          if (emailOutcome.status === "ACCEPTED") emailAcceptedCount += 1;
          else if (emailOutcome.status === "QUEUED_FOR_RETRY") emailRetryQueuedCount += 1;
          else emailFailedCount += 1;
        } catch (err) {
          emailFailedCount += 1;
          console.error("[leave] Failed to send leave cancellation email:", err.message);
        }

        try {
          await createNotificationOnce({
            recipientId: appt.patientId,
            type: NotificationType.APPOINTMENT_CANCELLED_BY_LEAVE,
            title: "Appointment Cancelled (Doctor on Leave)",
            message: `${doctorDisplayName} is on leave on ${date}. Your appointment on ${formattedSlot} was cancelled. Please rebook another slot at your convenience.`,
            relatedEntityId: appt.id,
            relatedEntityType: "APPOINTMENT",
            actionUrl: "/patient/book",
            idempotencyKey: `leave_cancel_appt:${appt.id}:${appt.patientId}`,
          });
        } catch (err) {
          console.error("[leave] Failed to create in-app notification:", err.message);
        }
      })
    );
  }

  return {
    leave,
    affectedAppointments: cancelledBookedCount,
    invalidatedHolds,
    updatedRequest,
    integrations: {
      email: {
        accepted: emailAcceptedCount,
        queuedForRetry: emailRetryQueuedCount,
        failedOrUnconfigured: emailFailedCount,
      },
      calendar: {
        synchronized: calendarSyncedCount,
        notConnected: calendarNotConnectedCount,
        failed: calendarFailedCount,
      },
    },
  };
}
