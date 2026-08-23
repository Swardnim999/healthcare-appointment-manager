import prisma from "../utils/db.js";
import { sendEmail } from "./email.js";
import { deleteCalendarEvent } from "./calendar.js";
import { formatDoctorDisplayName } from "../utils/formatters.js";
import { createNotificationOnce, NotificationType } from "./notifications.js";

/**
 * Shared core machinery for applying operational doctor leave:
 * 1. Upserts DoctorLeave record in DB
 * 2. Identifies all conflicting BOOKED appointments on the target date
 * 3. Transitions BOOKED appointments to CANCELLED_BY_LEAVE
 * 4. Cleans up Google Calendar events for both patient and doctor
 * 5. Sends LEAVE_CANCELLATION notification emails to affected patients
 * 6. Sends in-app notifications to affected patients with idempotency
 * 7. Invalidates any active HELD slots on that date
 */
export async function applyDoctorLeave({ doctorId, date, reason }) {
  if (!doctorId || !date) {
    throw new Error("doctorId and date are required to apply doctor leave");
  }

  const doctor = await prisma.doctorProfile.findUnique({
    where: { id: doctorId },
    include: { user: true },
  });
  if (!doctor) {
    const error = new Error("Doctor profile not found");
    error.statusCode = 404;
    throw error;
  }

  const leave = await prisma.doctorLeave.upsert({
    where: { doctorId_date: { doctorId, date } },
    update: { reason },
    create: { doctorId, date, reason },
  });

  const dayStartLocal = new Date(date + "T00:00:00");
  const dayEndLocal = new Date(date + "T23:59:59.999");
  const dayStartUtc = new Date(date + "T00:00:00.000Z");
  const dayEndUtc = new Date(date + "T23:59:59.999Z");
  const minStart = dayStartLocal < dayStartUtc ? dayStartLocal : dayStartUtc;
  const maxEnd = dayEndLocal > dayEndUtc ? dayEndLocal : dayEndUtc;

  // Cancel existing BOOKED appointments on that date and notify patients
  const affected = await prisma.appointment.findMany({
    where: { doctorId, status: "BOOKED", slotStart: { gte: minStart, lte: maxEnd } },
    include: { patient: true },
  });

  const doctorDisplayName = formatDoctorDisplayName(doctor.user?.name || "Doctor");
  for (const appt of affected) {
    await prisma.appointment.update({
      where: { id: appt.id },
      data: { status: "CANCELLED_BY_LEAVE" },
    });

    try {
      await deleteCalendarEvent(appt.patientId, appt.patientCalendarEventId);
    } catch (err) {
      console.error("[leave] Failed to delete patient calendar event:", err.message);
    }

    try {
      await deleteCalendarEvent(doctor.userId, appt.doctorCalendarEventId);
    } catch (err) {
      console.error("[leave] Failed to delete doctor calendar event:", err.message);
    }

    try {
      await sendEmail({
        to: appt.patient.email,
        subject: "Your Appointment Has Been Cancelled (Doctor Unavailable)",
        text: `We're sorry — ${doctorDisplayName} is unavailable on ${date}${reason ? ` (${reason})` : ""}. Your appointment scheduled for ${appt.slotStart.toLocaleString()} has been cancelled. Please rebook another slot at your convenience.`,
        type: "LEAVE_CANCELLATION",
        appointmentId: appt.id,
      });
    } catch (err) {
      console.error("[leave] Failed to send leave cancellation email:", err.message);
    }

    try {
      await createNotificationOnce({
        recipientId: appt.patientId,
        type: NotificationType.APPOINTMENT_CANCELLED_BY_LEAVE,
        title: "Appointment Cancelled (Doctor on Leave)",
        message: `${doctorDisplayName} is on leave on ${date}. Your appointment on ${appt.slotStart.toLocaleString()} was cancelled. Please rebook another slot at your convenience.`,
        relatedEntityId: appt.id,
        relatedEntityType: "APPOINTMENT",
        actionUrl: "/patient/book",
        idempotencyKey: `leave_cancel_appt:${appt.id}:${appt.patientId}`,
      });
    } catch (err) {
      console.error("[leave] Failed to create in-app notification:", err.message);
    }
  }

  // Invalidate any active HELD appointments on that date
  const held = await prisma.appointment.findMany({
    where: { doctorId, status: "HELD", slotStart: { gte: minStart, lte: maxEnd } },
  });
  for (const h of held) {
    await prisma.appointment.update({
      where: { id: h.id },
      data: { status: "CANCELLED_BY_LEAVE", holdExpiresAt: null },
    });
  }

  return {
    leave,
    affectedAppointments: affected.length,
    invalidatedHolds: held.length,
  };
}
