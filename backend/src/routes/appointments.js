import { Router } from "express";
import { Prisma } from "@prisma/client";
import prisma from "../utils/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import {
  generatePreVisitSummary,
  generatePostVisitSummary,
  normalizeUrgency,
  resolveEffectiveAiUrgency,
} from "../services/llm.js";
import { sendEmailDetailed } from "../services/email.js";
import {
  createCalendarEventDetailed,
  updateCalendarEventDetailed,
  deleteCalendarEventDetailed,
} from "../services/calendar.js";
import { isValidDoctorSlotTime } from "./doctors.js";
import { formatDoctorDisplayName } from "../utils/formatters.js";
import { createNotificationOnce, NotificationType } from "../services/notifications.js";
import { recordAuditEvent, recordSecurityEvent, AuditCategory, AuditAction } from "../services/audit.js";
import {
  addClinicDays,
  clinicLocalToUtcDate,
  formatClinicDateTime,
  getClinicDateStr,
} from "../utils/timezone.js";
import { withDoctorLockTransaction } from "../utils/locking.js";
import { classifyMedicationRegimen, resolvePrescriptionStartAt } from "../utils/medications.js";
import { classifyAppointmentTemporal } from "../utils/appointmentClassification.js";
import { summarizeEmailIntegration, summarizeCalendarIntegration } from "../utils/integrations.js";

function serializeAppointment(appt) {
  const preVisitSummary = safeParse(appt.preVisitSummary);
  const prescription = safeParse(appt.prescription) || [];
  const postVisitSummary = safeParse(appt.postVisitSummary);
  const firstItem = Array.isArray(prescription) && prescription.length > 0 ? prescription[0] : null;
  const earliestReminder = Array.isArray(appt.medicationReminders) && appt.medicationReminders.length > 0
    ? appt.medicationReminders[0].createdAt
    : null;
  const { startAt, source } = resolvePrescriptionStartAt(firstItem, appt, earliestReminder);
  const medicationRegimens = appt.status === "COMPLETED" && Array.isArray(prescription)
    ? prescription
        .filter((p) => p && p.drug)
        .map((p) => ({
          drug: p.drug,
          dose: p.dose || "",
          frequency: p.frequency || "",
          ...classifyMedicationRegimen({
            item: p,
            appointment: appt,
            earliestReminderCreatedAt: earliestReminder,
          }),
        }))
    : [];
  const { medicationReminders: _omitReminders, ...rest } = appt;

  return {
    ...rest,
    temporalClassification: classifyAppointmentTemporal(appt),
    urgency: resolveEffectiveAiUrgency(preVisitSummary, appt.urgency),
    prescriptionStartAt: appt.status === "COMPLETED" && startAt ? startAt.toISOString() : null,
    prescriptionStartSource: appt.status === "COMPLETED" ? source : null,
    activeMedicationCount: medicationRegimens.filter((m) => m.status === "ACTIVE").length,
    medicationRegimens,
    preVisitSummary,
    prescription,
    postVisitSummary,
  };
}

async function cleanupStaleSlotAtStart(tx, { doctorId, slotStart, now, excludeAppointmentId = null }) {
  const stale = await tx.appointment.findMany({
    where: {
      doctorId,
      slotStart,
      ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      OR: [
        { status: "HELD", holdExpiresAt: null },
        { status: "HELD", holdExpiresAt: { lte: now } },
        { status: { in: ["CANCELLED", "CANCELLED_BY_LEAVE"] } },
      ],
    },
    select: { id: true },
  });

  if (stale.length === 0) return;

  const staleIds = stale.map((s) => s.id);
  await tx.emailLog.updateMany({
    where: { appointmentId: { in: staleIds } },
    data: { appointmentId: null },
  });
  await tx.medicationReminder.deleteMany({
    where: { appointmentId: { in: staleIds } },
  });
  await tx.appointment.deleteMany({
    where: { id: { in: staleIds } },
  });
}

async function cleanupInvalidOrExpiredHold(tx, { id, now }) {
  const staleHold = await tx.appointment.findFirst({
    where: {
      id,
      status: "HELD",
      OR: [{ holdExpiresAt: null }, { holdExpiresAt: { lte: now } }],
    },
    select: { id: true },
  });
  if (!staleHold) return false;

  await tx.emailLog.updateMany({
    where: { appointmentId: id },
    data: { appointmentId: null },
  });
  await tx.medicationReminder.deleteMany({
    where: { appointmentId: id },
  });
  const deleted = await tx.appointment.deleteMany({
    where: {
      id,
      status: "HELD",
      OR: [{ holdExpiresAt: null }, { holdExpiresAt: { lte: now } }],
    },
  });
  return deleted.count > 0;
}

const router = Router();
const HOLD_TTL_MS = (Number(process.env.SLOT_HOLD_TTL_SECONDS) || 300) * 1000;

/**
 * STEP 1 — HOLD a slot.
 *
 * Double-booking prevention strategy:
 *  - `slotStart` + `doctorId` has a DB-level UNIQUE constraint (see schema).
 *  - We attempt to INSERT a row with status=HELD. If two patients race for
 *    the same slot, the database itself rejects the second INSERT with a
 *    unique-constraint violation (P2002) — this is atomic and correct even
 *    under concurrent requests, unlike a "check-then-insert" pattern which
 *    has a race window.
 *  - The HELD row expires after SLOT_HOLD_TTL_SECONDS (default 5 min) via
 *    `holdExpiresAt`. Expired holds are treated as free by the slots query
 *    and get overwritten/cleaned up lazily (see /confirm and the sweep in
 *    doctors.js's availability query, which filters out expired holds).
 *  - This models a real "shopping cart hold" pattern: hold slot -> fill
 *    symptom form -> confirm within the TTL, or the slot is released.
 */
router.post("/hold", requireAuth, requireRole("PATIENT"), async (req, res) => {
  const { doctorId, slotStart } = req.body;
  if (!doctorId || !slotStart) return res.status(400).json({ error: "doctorId and slotStart required" });

  const start = new Date(slotStart);
  if (isNaN(start.getTime())) {
    return res.status(400).json({ error: "Invalid slotStart timestamp" });
  }
  if (start.getTime() <= Date.now()) {
    return res.status(400).json({ error: "Cannot hold an appointment slot in the past" });
  }

  try {
    const held = await withDoctorLockTransaction([doctorId], async (tx) => {
      const doctor = await tx.doctorProfile.findUnique({ where: { id: doctorId } });
      if (!doctor) {
        throw new Error("DOCTOR_NOT_FOUND");
      }

      if (!isValidDoctorSlotTime(doctor, start)) {
        throw new Error("INVALID_SLOT");
      }

      const end = new Date(start.getTime() + doctor.slotDurationMin * 60 * 1000);
      const clinicDate = getClinicDateStr(start);
      const onLeave = await tx.doctorLeave.findFirst({
        where: { doctorId, date: clinicDate },
      });
      if (onLeave) {
        throw new Error("ON_LEAVE");
      }

      const now = new Date();
      // Remove stale records sitting at this exact unique (doctorId, slotStart) key
      // (expired/invalid HELD rows or previously cancelled slots); historical COMPLETED records remain untouched.
      await cleanupStaleSlotAtStart(tx, { doctorId, slotStart: start, now });

      // Guard against overlapping active intervals (valid across slotDurationMin changes).
      // Expired or missing-expiry HELD rows do not match `holdExpiresAt > now` and cannot block valid slots.
      const overlapping = await tx.appointment.findFirst({
        where: {
          doctorId,
          slotStart: { lt: end },
          slotEnd: { gt: start },
          OR: [
            { status: { in: ["BOOKED", "COMPLETED"] } },
            { status: "HELD", holdExpiresAt: { gt: now } },
          ],
        },
        select: { id: true },
      });
      if (overlapping) {
        throw new Error("SLOT_CONFLICT");
      }

      return tx.appointment.create({
        data: {
          doctorId,
          patientId: req.user.id,
          slotStart: start,
          slotEnd: end,
          status: "HELD",
          holdExpiresAt: new Date(now.getTime() + HOLD_TTL_MS),
        },
      });
    });

    await recordAuditEvent({
      req,
      action: AuditAction.APPOINTMENT_HELD,
      category: AuditCategory.APPOINTMENT,
      resourceType: "APPOINTMENT",
      resourceId: held.id,
      metadata: { doctorId, slotStart: start.toISOString(), holdExpiresAt: held.holdExpiresAt },
    });

    res.status(201).json({ appointmentId: held.id, holdExpiresAt: held.holdExpiresAt });
  } catch (err) {
    if (err.message === "DOCTOR_NOT_FOUND") {
      return res.status(404).json({ error: "Doctor not found" });
    }
    if (err.message === "INVALID_SLOT") {
      return res.status(400).json({ error: "The selected time is not a valid appointment slot for this doctor" });
    }
    if (err.message === "ON_LEAVE") {
      return res.status(409).json({ error: "Doctor is on leave on this date" });
    }
    if (err.message === "SLOT_CONFLICT" || (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) {
      return res.status(409).json({ error: "This slot was just taken by another patient. Please pick another slot." });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to hold slot" });
  }
});

/**
 * STEP 2 — CONFIRM booking with symptom form. Generates the AI pre-visit
 * summary (never blocks booking if the LLM call fails), sends confirmation
 * emails to patient + doctor, and creates calendar events for both.
 */
router.post("/:id/confirm", requireAuth, requireRole("PATIENT"), async (req, res) => {
  const { id } = req.params;
  const { symptomText } = req.body;

  const appt = await prisma.appointment.findUnique({
    where: { id },
    include: { doctor: { include: { user: true } }, patient: true },
  });
  if (!appt || appt.patientId !== req.user.id) return res.status(404).json({ error: "Appointment not found" });
  if (appt.status === "BOOKED") return res.status(409).json({ error: "Appointment is already confirmed" });
  if (appt.status === "CANCELLED_BY_LEAVE") {
    return res.status(409).json({ error: "Doctor is on leave on this date. Please select another slot." });
  }
  if (appt.status !== "HELD") return res.status(400).json({ error: "Appointment is not in a holdable state" });

  const preCheckNow = new Date();
  const hasInvalidOrExpiredPreCheck =
    !appt.holdExpiresAt ||
    isNaN(new Date(appt.holdExpiresAt).getTime()) ||
    appt.holdExpiresAt <= preCheckNow;

  if (hasInvalidOrExpiredPreCheck) {
    const preCleanupOutcome = await withDoctorLockTransaction([appt.doctorId], async (tx) => {
      const current = await tx.appointment.findUnique({ where: { id } });
      if (!current || current.patientId !== req.user.id) return "NOT_FOUND";
      if (current.status === "BOOKED") return "ALREADY_BOOKED";
      if (current.status === "CANCELLED_BY_LEAVE") return "CANCELLED_BY_LEAVE";
      if (current.status !== "HELD") return "INVALID_STATUS";

      const txNow = new Date();
      if (
        !current.holdExpiresAt ||
        isNaN(new Date(current.holdExpiresAt).getTime()) ||
        current.holdExpiresAt <= txNow
      ) {
        await cleanupInvalidOrExpiredHold(tx, { id, now: txNow });
        return "EXPIRED";
      }
      return "ACTIVE";
    });

    if (preCleanupOutcome === "NOT_FOUND") return res.status(404).json({ error: "Appointment not found" });
    if (preCleanupOutcome === "ALREADY_BOOKED") return res.status(409).json({ error: "Appointment is already confirmed" });
    if (preCleanupOutcome === "CANCELLED_BY_LEAVE") {
      return res.status(409).json({ error: "Doctor is on leave on this date. Please select another slot." });
    }
    if (preCleanupOutcome === "INVALID_STATUS") {
      return res.status(400).json({ error: "Appointment is not in a holdable state" });
    }
    if (preCleanupOutcome === "EXPIRED") {
      return res.status(410).json({ error: "Your slot hold expired or is invalid. Please select a slot again." });
    }
  }

  // Fast pre-check for doctor leave before calling Gemini
  const apptClinicDate = getClinicDateStr(appt.slotStart);
  const doctorOnLeave = await prisma.doctorLeave.findFirst({
    where: { doctorId: appt.doctorId, date: apptClinicDate },
  });
  if (doctorOnLeave) {
    const leaveOutcome = await withDoctorLockTransaction([appt.doctorId], async (tx) => {
      const current = await tx.appointment.findUnique({ where: { id } });
      if (!current || current.patientId !== req.user.id) return "NOT_FOUND";
      if (current.status === "BOOKED") return "ALREADY_BOOKED";
      if (current.status === "CANCELLED_BY_LEAVE") return "CANCELLED_BY_LEAVE";
      if (current.status === "HELD") {
        await tx.appointment.updateMany({
          where: { id, status: "HELD" },
          data: { status: "CANCELLED_BY_LEAVE", holdExpiresAt: null },
        });
        return "CANCELLED_BY_LEAVE";
      }
      return "INVALID_STATUS";
    });
    if (leaveOutcome === "NOT_FOUND") return res.status(404).json({ error: "Appointment not found" });
    if (leaveOutcome === "ALREADY_BOOKED") return res.status(409).json({ error: "Appointment is already confirmed" });
    if (leaveOutcome === "INVALID_STATUS") return res.status(400).json({ error: "Appointment is not in a holdable state" });
    return res.status(409).json({ error: "Doctor is on leave on this date. Please select another slot." });
  }

  // LLM call — kept outside database locks/transactions so network latency never blocks DB rows.
  const aiSummary = await generatePreVisitSummary(symptomText || "No symptoms provided");
  const assessedUrgency = aiSummary._aiFailed ? null : normalizeUrgency(aiSummary.urgency);

  // Atomic conditional HELD -> BOOKED transition coordinated by per-doctor lock
  const transition = await withDoctorLockTransaction([appt.doctorId], async (tx) => {
    const current = await tx.appointment.findUnique({ where: { id } });
    if (!current || current.patientId !== req.user.id) {
      return { outcome: "NOT_FOUND" };
    }
    if (current.status === "BOOKED") {
      return { outcome: "ALREADY_BOOKED" };
    }
    if (current.status === "CANCELLED_BY_LEAVE") {
      return { outcome: "CANCELLED_BY_LEAVE" };
    }
    if (current.status !== "HELD") {
      return { outcome: "INVALID_STATUS" };
    }

    const txNow = new Date();
    if (
      !current.holdExpiresAt ||
      isNaN(new Date(current.holdExpiresAt).getTime()) ||
      current.holdExpiresAt <= txNow
    ) {
      await cleanupInvalidOrExpiredHold(tx, { id, now: txNow });
      return { outcome: "EXPIRED" };
    }

    const leaveInTx = await tx.doctorLeave.findFirst({
      where: { doctorId: current.doctorId, date: apptClinicDate },
    });
    if (leaveInTx) {
      await tx.appointment.updateMany({
        where: { id, status: "HELD" },
        data: { status: "CANCELLED_BY_LEAVE", holdExpiresAt: null },
      });
      return { outcome: "CANCELLED_BY_LEAVE" };
    }

    const overlappingActive = await tx.appointment.findFirst({
      where: {
        doctorId: current.doctorId,
        id: { not: id },
        slotStart: { lt: current.slotEnd },
        slotEnd: { gt: current.slotStart },
        OR: [
          { status: { in: ["BOOKED", "COMPLETED"] } },
          { status: "HELD", holdExpiresAt: { gt: txNow } },
        ],
      },
      select: { id: true },
    });
    if (overlappingActive) {
      return { outcome: "CONFLICT" };
    }

    const claim = await tx.appointment.updateMany({
      where: {
        id,
        patientId: req.user.id,
        status: "HELD",
        holdExpiresAt: { gt: txNow },
      },
      data: {
        status: "BOOKED",
        symptomText,
        preVisitSummary: JSON.stringify(aiSummary),
        urgency: assessedUrgency,
        holdExpiresAt: null,
      },
    });

    if (claim.count === 0) {
      return { outcome: "CONFLICT" };
    }

    const updatedAppt = await tx.appointment.findUnique({ where: { id } });
    return { outcome: "BOOKED", updatedAppt };
  });

  if (transition.outcome === "NOT_FOUND") {
    return res.status(404).json({ error: "Appointment not found" });
  }
  if (transition.outcome === "EXPIRED") {
    return res.status(410).json({ error: "Your slot hold expired or is invalid. Please select a slot again." });
  }
  if (transition.outcome === "CANCELLED_BY_LEAVE") {
    return res.status(409).json({ error: "Doctor is on leave on this date. Please select another slot." });
  }
  if (transition.outcome === "ALREADY_BOOKED" || transition.outcome === "CONFLICT") {
    return res.status(409).json({ error: "Appointment was already confirmed or is no longer held." });
  }
  if (transition.outcome === "INVALID_STATUS") {
    return res.status(400).json({ error: "Appointment is not in a holdable state" });
  }

  const updated = transition.updatedAppt;

  // Side effects run ONLY after the atomic HELD -> BOOKED transition succeeds.
  const when = formatClinicDateTime(appt.slotStart);
  const doctorDisplayName = formatDoctorDisplayName(appt.doctor.user.name);
  const isAiAssessed = !aiSummary._aiFailed && Boolean(assessedUrgency);
  const urgencyText = isAiAssessed
    ? `AI-Assessed Urgency: ${assessedUrgency}`
    : "AI assessment unavailable — clinician review required";

  let patientEmailOutcome = { status: "FAILED", transportAccepted: false, queuedForRetry: false, logId: null };
  let doctorEmailOutcome = { status: "FAILED", transportAccepted: false, queuedForRetry: false, logId: null };
  try {
    patientEmailOutcome = await sendEmailDetailed({
      to: appt.patient.email,
      subject: "Appointment Confirmed",
      text: `Your appointment with ${doctorDisplayName} is confirmed for ${when}.`,
      type: "BOOKING_CONFIRMATION",
      appointmentId: id,
    });
  } catch (emailErr) {
    console.error("[appointments] Patient confirmation email failed (non-blocking):", emailErr.message);
  }
  try {
    doctorEmailOutcome = await sendEmailDetailed({
      to: appt.doctor.user.email,
      subject: "New Appointment Booked",
      text: `New appointment with ${appt.patient.name} on ${when}. ${urgencyText}. Intake summary: ${aiSummary.chiefComplaint}`,
      type: "BOOKING_CONFIRMATION",
      appointmentId: id,
    });
  } catch (emailErr) {
    console.error("[appointments] Doctor confirmation email failed (non-blocking):", emailErr.message);
  }

  const patientCalOutcome = await createCalendarEventDetailed(appt.patientId, {
    summary: `Appointment with ${doctorDisplayName}`,
    description: `Clinic visit. Intake summary: ${aiSummary.chiefComplaint || "N/A"}`,
    start: appt.slotStart,
    end: appt.slotEnd,
  });
  const doctorCalOutcome = await createCalendarEventDetailed(appt.doctor.userId, {
    summary: `Patient: ${appt.patient.name}`,
    description: `${urgencyText}. ${aiSummary.chiefComplaint || ""}`,
    start: appt.slotStart,
    end: appt.slotEnd,
  });
  const patientEventId = patientCalOutcome.eventId;
  const doctorEventId = doctorCalOutcome.eventId;

  const calAttach = await prisma.appointment.updateMany({
    where: { id, status: "BOOKED" },
    data: { patientCalendarEventId: patientEventId, doctorCalendarEventId: doctorEventId },
  });
  if (calAttach.count === 0) {
    if (patientEventId) await deleteCalendarEventDetailed(appt.patientId, patientEventId);
    if (doctorEventId) await deleteCalendarEventDetailed(appt.doctor.userId, doctorEventId);
  } else {
    updated.patientCalendarEventId = patientEventId;
    updated.doctorCalendarEventId = doctorEventId;
  }

  // In-app Notifications
  try {
    await createNotificationOnce({
      recipientId: appt.patientId,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: "Appointment Confirmed",
      message: `Your consultation with ${doctorDisplayName} on ${when} is confirmed.`,
      relatedEntityId: id,
      relatedEntityType: "APPOINTMENT",
      actionUrl: "/patient/appointments",
      idempotencyKey: `booking_confirm:${id}:${appt.patientId}`,
    });
  } catch (notifErr) {
    console.error("[appointments] Patient booking notification failed (non-blocking):", notifErr.message);
  }

  try {
    await createNotificationOnce({
      recipientId: appt.doctor.userId,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: "New Appointment Booked",
      message: `Patient ${appt.patient.name} booked an appointment on ${when}. ${urgencyText}.`,
      relatedEntityId: id,
      relatedEntityType: "APPOINTMENT",
      actionUrl: `/doctor/appointments/${id}`,
      idempotencyKey: `booking_confirm:${id}:${appt.doctor.userId}`,
    });
  } catch (notifErr) {
    console.error("[appointments] Doctor booking notification failed (non-blocking):", notifErr.message);
  }

  const integrations = {
    email: summarizeEmailIntegration({
      patient: patientEmailOutcome,
      doctor: doctorEmailOutcome,
    }),
    calendar: summarizeCalendarIntegration({
      patient: patientCalOutcome,
      doctor: doctorCalOutcome,
    }),
  };

  await recordAuditEvent({
    req,
    action: AuditAction.APPOINTMENT_BOOKED,
    category: AuditCategory.APPOINTMENT,
    resourceType: "APPOINTMENT",
    resourceId: id,
    targetUserId: appt.doctor.userId,
    metadata: {
      patientId: appt.patientId,
      doctorId: appt.doctorId,
      doctorUserId: appt.doctor.userId,
      slotStart: appt.slotStart.toISOString(),
      urgency: assessedUrgency,
      aiAssessmentFailed: Boolean(aiSummary._aiFailed),
      emailStatus: integrations.email.status,
      calendarStatus: integrations.calendar.status,
    },
  });

  res.json({
    ...serializeAppointment(updated),
    urgency: assessedUrgency,
    preVisitSummary: aiSummary,
    integrations,
  });
});

// Doctor's appointments with pre-visit AI summary, parsed prescription, and post-visit summary
router.get("/doctor/mine", requireAuth, requireRole("DOCTOR"), async (req, res) => {
  const doctorProfile = await prisma.doctorProfile.findUnique({ where: { userId: req.user.id } });
  if (!doctorProfile) return res.status(404).json({ error: "Doctor profile not found" });

  const { status } = req.query;
  const statusFilter = status
    ? { in: status.split(",").map((s) => s.trim()) }
    : { in: ["BOOKED", "COMPLETED", "CANCELLED", "CANCELLED_BY_LEAVE"] };

  const appts = await prisma.appointment.findMany({
    where: { doctorId: doctorProfile.id, status: statusFilter },
    include: {
      patient: { select: { id: true, name: true, email: true } },
      medicationReminders: { select: { createdAt: true }, orderBy: { createdAt: "asc" }, take: 1 },
    },
    orderBy: { slotStart: "asc" },
  });
  res.json(appts.map(serializeAppointment));
});

// Patient's own appointments
router.get("/patient/mine", requireAuth, requireRole("PATIENT"), async (req, res) => {
  const appts = await prisma.appointment.findMany({
    where: { patientId: req.user.id, status: { in: ["BOOKED", "COMPLETED"] } },
    include: {
      doctor: { include: { user: { select: { id: true, name: true, email: true } } } },
      medicationReminders: { select: { createdAt: true }, orderBy: { createdAt: "asc" }, take: 1 },
    },
    orderBy: { slotStart: "asc" },
  });
  res.json(appts.map(serializeAppointment));
});

/**
 * GET /api/appointments/:id
 * Retrieve full details for a single appointment.
 * Authorized for:
 *   - Attending doctor (or ADMIN)
 *   - Booked patient (or ADMIN)
 */
router.get("/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  const appt = await prisma.appointment.findUnique({
    where: { id },
    include: {
      doctor: {
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
      },
      patient: {
        select: { id: true, name: true, email: true },
      },
    },
  });

  if (!appt) {
    return res.status(404).json({ error: "Appointment not found" });
  }

  // Authorization check
  let isAuthorized = false;
  if (req.user.role === "ADMIN") {
    isAuthorized = true;
  } else if (req.user.role === "PATIENT" && appt.patientId === req.user.id) {
    isAuthorized = true;
  } else if (req.user.role === "DOCTOR") {
    const doctorProfile = await prisma.doctorProfile.findUnique({
      where: { userId: req.user.id },
    });
    if (doctorProfile && appt.doctorId === doctorProfile.id) {
      isAuthorized = true;
    }
  }

  if (!isAuthorized) {
    return res.status(403).json({ error: "Not authorized to access this appointment" });
  }

  res.json(serializeAppointment(appt));
});

/**
 * PATCH /api/appointments/:id/draft
 * Doctor saves consultation draft (notes and/or prescription) without completing.
 * Keeps status as BOOKED, does NOT trigger AI post-visit summary or send emails.
 */
router.patch("/:id/draft", requireAuth, requireRole("DOCTOR"), async (req, res) => {
  const { id } = req.params;
  const { clinicalNotes, prescription } = req.body;

  const appt = await prisma.appointment.findUnique({
    where: { id },
    include: { doctor: true, patient: true },
  });
  if (!appt) return res.status(404).json({ error: "Appointment not found" });

  const doctorProfile = await prisma.doctorProfile.findUnique({ where: { userId: req.user.id } });
  if (!doctorProfile || appt.doctorId !== doctorProfile.id) {
    return res.status(403).json({ error: "Not authorized to edit this appointment" });
  }

  if (appt.status === "COMPLETED") {
    return res.status(400).json({ error: "Cannot edit draft for a completed appointment" });
  }
  if (appt.status === "CANCELLED" || appt.status === "CANCELLED_BY_LEAVE") {
    return res.status(400).json({ error: "Cannot edit draft for a cancelled appointment" });
  }
  if (appt.status !== "BOOKED") {
    return res.status(400).json({ error: `Cannot edit draft for appointment in ${appt.status} status` });
  }

  // Validate and clean prescription entries if provided
  const cleanedPrescription = [];
  if (Array.isArray(prescription)) {
    for (let i = 0; i < prescription.length; i++) {
      const p = prescription[i];
      if (!p || typeof p !== "object") continue;
      const drug = typeof p.drug === "string" ? p.drug.trim() : "";
      const dose = typeof p.dose === "string" ? p.dose.trim() : "";
      const frequency = typeof p.frequency === "string" ? p.frequency.trim() : "once daily";
      const days = Number(p.days) || 1;
      if (drug || dose) {
        cleanedPrescription.push({ drug, dose, frequency, days: Math.max(1, days) });
      }
    }
  }

  const updated = await prisma.appointment.update({
    where: { id },
    data: {
      ...(clinicalNotes !== undefined && { clinicalNotes: typeof clinicalNotes === "string" ? clinicalNotes : "" }),
      ...(prescription !== undefined && { prescription: JSON.stringify(cleanedPrescription) }),
    },
    include: {
      doctor: { include: { user: { select: { id: true, name: true, email: true } } } },
      patient: { select: { id: true, name: true, email: true } },
    },
  });

  await recordAuditEvent({
    req,
    action: AuditAction.CONSULTATION_DRAFT_SAVED,
    category: AuditCategory.CONSULTATION,
    resourceType: "APPOINTMENT",
    resourceId: id,
    targetUserId: appt.patientId,
    metadata: {
      patientId: appt.patientId,
      hasNotes: Boolean(clinicalNotes),
      prescriptionCount: cleanedPrescription.length,
    },
  });

  res.json({
    success: true,
    appointment: serializeAppointment(updated),
  });
});

/**
 * Doctor submits post-visit notes + prescription -> LLM generates a
 * patient-friendly summary -> medication reminders are scheduled based on
 * prescription frequency.
 */
router.post("/:id/complete", requireAuth, requireRole("DOCTOR"), async (req, res) => {
  const { id } = req.params;
  const { clinicalNotes, prescription } = req.body; // prescription: [{drug, dose, frequency, days}]

  const appt = await prisma.appointment.findUnique({
    where: { id },
    include: { doctor: true, patient: true },
  });
  if (!appt) return res.status(404).json({ error: "Appointment not found" });
  const doctorProfile = await prisma.doctorProfile.findUnique({ where: { userId: req.user.id } });
  if (!doctorProfile || appt.doctorId !== doctorProfile.id) return res.status(403).json({ error: "Not your appointment" });
  if (appt.status === "COMPLETED") {
    return res.status(400).json({ error: "Appointment is already completed" });
  }
  if (appt.status !== "BOOKED") {
    return res.status(400).json({ error: `Cannot complete appointment in ${appt.status} status` });
  }

  // Validate prescription rows
  const cleanedPrescription = [];
  if (Array.isArray(prescription)) {
    for (let i = 0; i < prescription.length; i++) {
      const p = prescription[i];
      if (!p || typeof p !== "object") continue;
      const drug = typeof p.drug === "string" ? p.drug.trim() : "";
      const dose = typeof p.dose === "string" ? p.dose.trim() : "";
      const frequency = typeof p.frequency === "string" ? p.frequency.trim() : "once daily";
      const rawDays = p.days !== undefined && p.days !== null && p.days !== "" ? Number(p.days) : 1;

      if (drug || dose || p.days !== undefined) {
        if (!drug) {
          return res.status(400).json({ error: `Prescription item #${i + 1} is missing a drug name` });
        }
        if (!dose) {
          return res.status(400).json({ error: `Prescription item #${i + 1} (${drug}) is missing a dosage` });
        }
        if (isNaN(rawDays) || rawDays < 1) {
          return res.status(400).json({ error: `Prescription item #${i + 1} (${drug}) duration must be at least 1 day` });
        }
        cleanedPrescription.push({ drug, dose, frequency, days: rawDays });
      }
    }
  }

  const aiSummary = await generatePostVisitSummary(clinicalNotes || "", cleanedPrescription);

  const completedAt = new Date();
  const prescriptionStartDateStr = getClinicDateStr(completedAt);
  const stampedPrescription = cleanedPrescription.map((med) => ({
    ...med,
    prescribedAt: completedAt.toISOString(),
  }));

  // Schedule medication reminders in clinic timezone across waking hours (08:00 -> 22:00),
  // omitting elapsed first-day dose times and never exceeding the prescribed duration.
  const reminders = [];
  for (const med of stampedPrescription) {
    const timesPerDay = parseFrequencyToTimesPerDay(med.frequency);
    const doseHours = calculateDailyDoseHours(timesPerDay);
    const days = Number(med.days) || 1;
    for (let d = 0; d < days; d++) {
      const targetDateStr = addClinicDays(prescriptionStartDateStr, d);
      for (const hour of doseHours) {
        const hhmm = `${String(hour).padStart(2, "0")}:00`;
        const scheduledAt = clinicLocalToUtcDate(targetDateStr, hhmm);
        if (scheduledAt.getTime() <= completedAt.getTime()) {
          continue;
        }
        reminders.push({
          appointmentId: id,
          drugName: med.drug,
          dose: med.dose,
          scheduledAt,
        });
      }
    }
  }

  const completionTx = await withDoctorLockTransaction([appt.doctorId], async (tx) => {
    const updateResult = await tx.appointment.updateMany({
      where: { id, doctorId: doctorProfile.id, status: "BOOKED" },
      data: {
        status: "COMPLETED",
        clinicalNotes: clinicalNotes || "",
        prescription: JSON.stringify(stampedPrescription),
        postVisitSummary: JSON.stringify(aiSummary),
      },
    });
    if (updateResult.count === 0) {
      return null;
    }

    if (reminders.length) {
      await tx.medicationReminder.createMany({ data: reminders });
    }
    return tx.appointment.findUnique({ where: { id } });
  });

  if (!completionTx) {
    return res.status(400).json({ error: "Appointment is already completed or cannot be modified" });
  }
  const updatedAppt = completionTx;

  const doctorDisplayName = formatDoctorDisplayName(appt.doctor.user?.name || "Doctor");

  // Format email body distinguishing AI-generated summary vs fallback standard discharge note
  let emailBody = `Hello ${appt.patient.name},\n\nYour consultation with ${doctorDisplayName} has been completed.\n\n`;
  if (aiSummary.summary) {
    const summaryHeading = aiSummary._aiFailed
      ? "DISCHARGE CARE NOTE (AI summary unavailable — refer to prescription and clinician notes):"
      : "CLINICAL SUMMARY (AI-Assisted Care Plan):";
    emailBody += `${summaryHeading}\n${aiSummary.summary}\n\n`;
  }
  if (cleanedPrescription.length > 0) {
    emailBody += `PRESCRIBED MEDICATIONS & DOSING SCHEDULE:\n`;
    cleanedPrescription.forEach((med, idx) => {
      emailBody += `${idx + 1}. ${med.drug} — ${med.dose} (${med.frequency}) for ${med.days} day(s)\n`;
    });
    emailBody += `\n`;
  }
  if (Array.isArray(aiSummary.followUpSteps) && aiSummary.followUpSteps.length > 0) {
    emailBody += `RECOMMENDED NEXT STEPS:\n`;
    aiSummary.followUpSteps.forEach((step) => {
      emailBody += `• ${step}\n`;
    });
    emailBody += `\n`;
  }
  emailBody += `You can view your complete medical record and medication schedule in your Vitalis Health dashboard.\n\nThank you,\nVitalis Health Clinical Care Team`;

  let completeEmailOutcome = { status: "FAILED", transportAccepted: false, queuedForRetry: false, logId: null };
  try {
    completeEmailOutcome = await sendEmailDetailed({
      to: appt.patient.email,
      subject: "Vitalis Health — Consultation Summary & Care Plan",
      text: emailBody,
      type: "CONSULTATION_COMPLETED",
      appointmentId: id,
    });
  } catch (emailErr) {
    console.error("[appointments] Consultation completed email dispatch failed (non-blocking):", emailErr.message);
  }

  // In-app Notifications
  try {
    await createNotificationOnce({
      recipientId: appt.patientId,
      type: NotificationType.CONSULTATION_COMPLETED,
      title: "Consultation Summary Ready",
      message: `${doctorDisplayName} has completed your consultation. Your medical records and post-visit discharge summary are ready.`,
      relatedEntityId: id,
      relatedEntityType: "APPOINTMENT",
      actionUrl: "/patient/medical-history",
      idempotencyKey: `consultation_complete:${id}:${appt.patientId}`,
    });
  } catch (notifErr) {
    console.error("[appointments] Consultation completed patient notification failed (non-blocking):", notifErr.message);
  }

  if (cleanedPrescription.length > 0) {
    try {
      await createNotificationOnce({
        recipientId: appt.patientId,
        type: NotificationType.PRESCRIPTION_ISSUED,
        title: "Prescription Regimen Issued",
        message: `${doctorDisplayName} prescribed ${cleanedPrescription.length} ${cleanedPrescription.length === 1 ? "medication" : "medications"}. View your active dosing schedule in My Medications.`,
        relatedEntityId: id,
        relatedEntityType: "APPOINTMENT",
        actionUrl: "/patient/medications",
        idempotencyKey: `prescription_issued:${id}:${appt.patientId}`,
      });
    } catch (notifErr) {
      console.error("[appointments] Prescription issued patient notification failed (non-blocking):", notifErr.message);
    }
  }

  try {
    await createNotificationOnce({
      recipientId: appt.doctor.userId,
      type: NotificationType.CONSULTATION_COMPLETED,
      title: "Consultation Charting Finalized",
      message: `Clinical chart and prescription for ${appt.patient.name} have been finalized and archived.`,
      relatedEntityId: id,
      relatedEntityType: "APPOINTMENT",
      actionUrl: `/doctor/appointments/${id}`,
      idempotencyKey: `doctor_consultation_complete:${id}:${appt.doctor.userId}`,
    });
  } catch (notifErr) {
    console.error("[appointments] Consultation completed doctor notification failed (non-blocking):", notifErr.message);
  }

  await recordAuditEvent({
    req,
    action: AuditAction.CONSULTATION_COMPLETED,
    category: AuditCategory.CONSULTATION,
    resourceType: "APPOINTMENT",
    resourceId: id,
    targetUserId: appt.patientId,
    metadata: {
      patientId: appt.patientId,
      doctorId: appt.doctorId,
      statusFrom: "BOOKED",
      statusTo: "COMPLETED",
      medicationCount: cleanedPrescription.length,
      reminderCount: reminders.length,
    },
  });

  if (cleanedPrescription.length > 0) {
    await recordAuditEvent({
      req,
      action: AuditAction.PRESCRIPTION_CREATED,
      category: AuditCategory.PRESCRIPTION,
      resourceType: "APPOINTMENT",
      resourceId: id,
      targetUserId: appt.patientId,
      metadata: {
        patientId: appt.patientId,
        medicationCount: cleanedPrescription.length,
      },
    });
  }

  res.json({
    ...serializeAppointment(updatedAppt),
    prescription: stampedPrescription,
    postVisitSummary: aiSummary,
    reminderCount: reminders.length,
    integrations: {
      email: summarizeEmailIntegration({ patient: completeEmailOutcome }),
    },
  });
});

// Cancel / reschedule
router.post("/:id/cancel", requireAuth, async (req, res) => {
  const { id } = req.params;
  const appt = await prisma.appointment.findUnique({
    where: { id },
    include: { doctor: { include: { user: true } }, patient: true },
  });
  if (!appt) return res.status(404).json({ error: "Appointment not found" });

  const isOwnerPatient = req.user.role === "PATIENT" && appt.patientId === req.user.id;
  const doctorProfile = req.user.role === "DOCTOR" ? await prisma.doctorProfile.findUnique({ where: { userId: req.user.id } }) : null;
  const isOwnerDoctor = doctorProfile && appt.doctorId === doctorProfile.id;
  if (!isOwnerPatient && !isOwnerDoctor && req.user.role !== "ADMIN") {
    await recordSecurityEvent({
      req,
      action: AuditAction.AUTHORIZATION_DENIED,
      reason: "Unauthorized attempt to cancel appointment",
      resourceType: "APPOINTMENT",
      resourceId: id,
    });
    return res.status(403).json({ error: "Not authorized to cancel this appointment" });
  }

  // Only BOOKED appointments can be cancelled
  if (appt.status !== "BOOKED") {
    return res.status(400).json({ error: `Cannot cancel appointment in '${appt.status}' status` });
  }

  const cancelOutcome = await withDoctorLockTransaction([appt.doctorId], async (tx) => {
    const current = await tx.appointment.findUnique({ where: { id } });
    if (!current) return { outcome: "NOT_FOUND" };
    if (current.status !== "BOOKED") return { outcome: "INVALID_STATUS", status: current.status };

    const claimed = await tx.appointment.updateMany({
      where: { id, status: "BOOKED" },
      data: { status: "CANCELLED" },
    });
    if (claimed.count === 0) return { outcome: "INVALID_STATUS", status: current.status };

    await tx.medicationReminder.deleteMany({
      where: { appointmentId: id },
    });
    return { outcome: "CANCELLED", current };
  });

  if (cancelOutcome.outcome === "NOT_FOUND") {
    return res.status(404).json({ error: "Appointment not found" });
  }
  if (cancelOutcome.outcome !== "CANCELLED") {
    return res.status(400).json({ error: `Cannot cancel appointment in '${cancelOutcome.status}' status` });
  }

  // Google Calendar event cleanup
  let patientCalDelete = { status: "NOT_CONNECTED", deleted: false };
  let doctorCalDelete = { status: "NOT_CONNECTED", deleted: false };
  try {
    patientCalDelete = await deleteCalendarEventDetailed(appt.patientId, appt.patientCalendarEventId);
    doctorCalDelete = await deleteCalendarEventDetailed(appt.doctor.userId, appt.doctorCalendarEventId);
  } catch (calErr) {
    console.error("[cancel] Google Calendar deletion failed (non-blocking):", calErr.message);
  }

  // Email notifications
  const formattedWhen = formatClinicDateTime(appt.slotStart);
  const doctorDisplayName = formatDoctorDisplayName(appt.doctor.user?.name || "Doctor");
  let patientCancelEmail = { status: "FAILED", transportAccepted: false, queuedForRetry: false, logId: null };
  let doctorCancelEmail = { status: "FAILED", transportAccepted: false, queuedForRetry: false, logId: null };
  try {
    patientCancelEmail = await sendEmailDetailed({
      to: appt.patient.email,
      subject: "Appointment Cancelled",
      text: `Your appointment with ${doctorDisplayName} on ${formattedWhen} has been cancelled.`,
      type: "CANCELLATION",
      appointmentId: appt.id,
    });
    doctorCancelEmail = await sendEmailDetailed({
      to: appt.doctor.user.email,
      subject: "Appointment Cancelled",
      text: `Appointment with ${appt.patient.name} on ${formattedWhen} has been cancelled.`,
      type: "CANCELLATION",
      appointmentId: appt.id,
    });
  } catch (emailErr) {
    console.error("[cancel] Cancel email notification failed (non-blocking):", emailErr.message);
  }

  // In-app Notifications
  try {
    await createNotificationOnce({
      recipientId: appt.patientId,
      type: NotificationType.APPOINTMENT_CANCELLED,
      title: "Appointment Cancelled",
      message: `Your appointment with ${doctorDisplayName} on ${formattedWhen} has been cancelled.`,
      relatedEntityId: id,
      relatedEntityType: "APPOINTMENT",
      actionUrl: "/patient/appointments",
      idempotencyKey: `cancel:${id}:${appt.patientId}`,
    });
  } catch (notifErr) {
    console.error("[appointments] Cancel patient notification failed (non-blocking):", notifErr.message);
  }

  try {
    await createNotificationOnce({
      recipientId: appt.doctor.userId,
      type: NotificationType.APPOINTMENT_CANCELLED,
      title: "Appointment Cancelled",
      message: `Appointment with ${appt.patient.name} on ${formattedWhen} has been cancelled.`,
      relatedEntityId: id,
      relatedEntityType: "APPOINTMENT",
      actionUrl: "/doctor",
      idempotencyKey: `cancel:${id}:${appt.doctor.userId}`,
    });
  } catch (notifErr) {
    console.error("[appointments] Cancel doctor notification failed (non-blocking):", notifErr.message);
  }

  await recordAuditEvent({
    req,
    action: AuditAction.APPOINTMENT_CANCELLED,
    category: AuditCategory.APPOINTMENT,
    resourceType: "APPOINTMENT",
    resourceId: id,
    targetUserId: req.user.role === "PATIENT" ? appt.doctor.userId : appt.patientId,
    metadata: {
      patientId: appt.patientId,
      doctorId: appt.doctorId,
      statusFrom: "BOOKED",
      statusTo: "CANCELLED",
      slotStart: appt.slotStart.toISOString(),
    },
  });

  const integrations = {
    email: summarizeEmailIntegration({
      patient: patientCancelEmail,
      doctor: doctorCancelEmail,
    }),
    calendar: summarizeCalendarIntegration({
      patient: patientCalDelete,
      doctor: doctorCalDelete,
    }),
  };

  res.json({ status: "CANCELLED", integrations });
});

// Reschedule appointment
router.post("/:id/reschedule", requireAuth, async (req, res) => {
  const { id } = req.params;
  const { newSlotStart, newDoctorId } = req.body;

  if (!newSlotStart) {
    return res.status(400).json({ error: "newSlotStart is required" });
  }

  const appt = await prisma.appointment.findUnique({
    where: { id },
    include: { doctor: { include: { user: true } }, patient: true },
  });
  if (!appt) return res.status(404).json({ error: "Appointment not found" });

  // Authorization check
  const isOwnerPatient = req.user.role === "PATIENT" && appt.patientId === req.user.id;
  const doctorProfile = req.user.role === "DOCTOR" ? await prisma.doctorProfile.findUnique({ where: { userId: req.user.id } }) : null;
  const isOwnerDoctor = doctorProfile && appt.doctorId === doctorProfile.id;
  if (!isOwnerPatient && !isOwnerDoctor && req.user.role !== "ADMIN") {
    await recordSecurityEvent({
      req,
      action: AuditAction.AUTHORIZATION_DENIED,
      reason: "Unauthorized attempt to reschedule appointment",
      resourceType: "APPOINTMENT",
      resourceId: id,
    });
    return res.status(403).json({ error: "Not authorized to reschedule this appointment" });
  }

  // Reschedulable state check: only BOOKED appointments can be rescheduled
  if (appt.status !== "BOOKED") {
    return res.status(400).json({ error: `Appointment in '${appt.status}' status cannot be rescheduled` });
  }

  const targetDoctorId = newDoctorId || appt.doctorId;

  const newStart = new Date(newSlotStart);
  if (isNaN(newStart.getTime())) {
    return res.status(400).json({ error: "Invalid newSlotStart date" });
  }
  if (newStart.getTime() <= Date.now()) {
    return res.status(400).json({ error: "Cannot reschedule to a past appointment slot" });
  }

  let updated;
  let targetDoctor;
  let newEnd;
  try {
    const txResult = await withDoctorLockTransaction([appt.doctorId, targetDoctorId], async (tx) => {
      const currentAppt = await tx.appointment.findUnique({ where: { id: appt.id } });
      if (!currentAppt) {
        throw new Error("APPT_NOT_FOUND");
      }
      if (currentAppt.status !== "BOOKED") {
        const stateErr = new Error("APPT_NOT_BOOKED");
        stateErr.currentStatus = currentAppt.status;
        throw stateErr;
      }

      const lockedDoctor = await tx.doctorProfile.findUnique({
        where: { id: targetDoctorId },
        include: { user: true },
      });
      if (!lockedDoctor) {
        throw new Error("DOCTOR_NOT_FOUND");
      }

      // Validate that the slot matches doctor's working schedule and slot duration using locked state
      if (!isValidDoctorSlotTime(lockedDoctor, newStart)) {
        throw new Error("INVALID_SLOT");
      }

      const computedNewEnd = new Date(newStart.getTime() + lockedDoctor.slotDurationMin * 60 * 1000);
      const clinicDate = getClinicDateStr(newStart);
      const onLeave = await tx.doctorLeave.findFirst({
        where: { doctorId: targetDoctorId, date: clinicDate },
      });
      if (onLeave) {
        throw new Error("ON_LEAVE");
      }

      const now = new Date();
      // 1. Clean up stale records at this exact unique target slot
      await cleanupStaleSlotAtStart(tx, {
        doctorId: targetDoctorId,
        slotStart: newStart,
        now,
        excludeAppointmentId: appt.id,
      });

      // 2. Check for active conflicts or interval overlaps at target slot
      const conflicting = await tx.appointment.findFirst({
        where: {
          doctorId: targetDoctorId,
          slotStart: { lt: computedNewEnd },
          slotEnd: { gt: newStart },
          id: { not: appt.id },
          OR: [
            { status: { in: ["BOOKED", "COMPLETED"] } },
            { status: "HELD", holdExpiresAt: { gt: now } },
          ],
        },
        select: { id: true },
      });
      if (conflicting) {
        throw new Error("SLOT_CONFLICT");
      }

      // 3. Atomically update the appointment to the new slot
      const claimed = await tx.appointment.updateMany({
        where: { id: appt.id, status: "BOOKED" },
        data: {
          doctorId: targetDoctorId,
          slotStart: newStart,
          slotEnd: computedNewEnd,
        },
      });
      if (claimed.count === 0) {
        throw new Error("APPT_NOT_BOOKED");
      }

      const updatedAppt = await tx.appointment.findUnique({ where: { id: appt.id } });
      return { updatedAppt, lockedDoctor, computedNewEnd };
    });
    updated = txResult.updatedAppt;
    targetDoctor = txResult.lockedDoctor;
    newEnd = txResult.computedNewEnd;
  } catch (err) {
    if (err.message === "APPT_NOT_FOUND") {
      return res.status(404).json({ error: "Appointment not found" });
    }
    if (err.message === "DOCTOR_NOT_FOUND") {
      return res.status(404).json({ error: "Target doctor not found" });
    }
    if (err.message === "APPT_NOT_BOOKED") {
      return res.status(400).json({ error: `Appointment in '${err.currentStatus || appt.status}' status cannot be rescheduled` });
    }
    if (err.message === "INVALID_SLOT") {
      return res.status(400).json({ error: "The selected time is not a valid appointment slot for this doctor" });
    }
    if (err.message === "ON_LEAVE") {
      return res.status(409).json({ error: "Doctor is on leave on the selected date" });
    }
    if (err.message === "SLOT_CONFLICT" || (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) {
      return res.status(409).json({ error: "The selected slot is already taken. Please choose another slot." });
    }
    console.error("[reschedule error]", err);
    return res.status(500).json({ error: "Failed to reschedule appointment" });
  }

  {
    // Side-effects outside lock/transaction: Google Calendar & Email failures must NOT roll back DB or return 500
    const isCrossDoctor = targetDoctor.id !== appt.doctorId;
    const targetDoctorDisplayName = formatDoctorDisplayName(targetDoctor.user.name);
    let patientCalOutcome = { status: "NOT_CONNECTED", eventId: appt.patientCalendarEventId || null };
    let doctorCalOutcome = { status: "NOT_CONNECTED", eventId: isCrossDoctor ? null : (appt.doctorCalendarEventId || null) };
    let previousDoctorCalDelete = null;

    try {
      patientCalOutcome = await updateCalendarEventDetailed(appt.patientId, appt.patientCalendarEventId, {
        summary: `Appointment with ${targetDoctorDisplayName}`,
        start: newStart,
        end: newEnd,
      });

      if (isCrossDoctor) {
        if (appt.doctorCalendarEventId) {
          previousDoctorCalDelete = await deleteCalendarEventDetailed(appt.doctor.userId, appt.doctorCalendarEventId);
        }
        doctorCalOutcome = await createCalendarEventDetailed(targetDoctor.userId, {
          summary: `Patient: ${appt.patient.name}`,
          description: `Rescheduled appointment. ${appt.symptomText ? `Symptoms: ${appt.symptomText}` : ""}`.trim(),
          start: newStart,
          end: newEnd,
        });
        const newDoctorEventId = doctorCalOutcome.eventId || null;
        const calAttach = await prisma.appointment.updateMany({
          where: { id: appt.id, status: "BOOKED", doctorId: targetDoctor.id, slotStart: newStart },
          data: { doctorCalendarEventId: newDoctorEventId },
        });
        if (calAttach.count === 0) {
          if (newDoctorEventId) {
            await deleteCalendarEventDetailed(targetDoctor.userId, newDoctorEventId);
          }
        } else {
          updated.doctorCalendarEventId = newDoctorEventId;
        }
      } else {
        doctorCalOutcome = await updateCalendarEventDetailed(targetDoctor.userId, appt.doctorCalendarEventId, {
          summary: `Patient: ${appt.patient.name}`,
          start: newStart,
          end: newEnd,
        });
      }
    } catch (calErr) {
      console.error("[reschedule] Google Calendar update failed (non-blocking):", calErr.message);
    }

    let patientEmailOutcome = { status: "FAILED", transportAccepted: false, queuedForRetry: false, logId: null };
    let doctorEmailOutcome = { status: "FAILED", transportAccepted: false, queuedForRetry: false, logId: null };
    try {
      const when = formatClinicDateTime(newStart);
      patientEmailOutcome = await sendEmailDetailed({
        to: appt.patient.email,
        subject: "Appointment Rescheduled",
        text: `Your appointment with ${targetDoctorDisplayName} has been rescheduled to ${when}.`,
        type: "BOOKING_CONFIRMATION",
        appointmentId: appt.id,
      });
      doctorEmailOutcome = await sendEmailDetailed({
        to: targetDoctor.user.email,
        subject: "Appointment Rescheduled",
        text: `Appointment with ${appt.patient.name} has been rescheduled to ${when}.`,
        type: "BOOKING_CONFIRMATION",
        appointmentId: appt.id,
      });
    } catch (emailErr) {
      console.error("[reschedule] Reschedule email notification failed (non-blocking):", emailErr.message);
    }

    // In-app Notifications
    try {
      const when = formatClinicDateTime(newStart);
      await createNotificationOnce({
        recipientId: appt.patientId,
        type: NotificationType.APPOINTMENT_RESCHEDULED,
        title: "Appointment Rescheduled",
        message: `Your consultation with ${targetDoctorDisplayName} has been rescheduled to ${when}.`,
        relatedEntityId: appt.id,
        relatedEntityType: "APPOINTMENT",
        actionUrl: "/patient/appointments",
        idempotencyKey: `reschedule:${appt.id}:${newStart.toISOString()}:${appt.patientId}`,
      });
    } catch (notifErr) {
      console.error("[reschedule] Reschedule patient notification failed (non-blocking):", notifErr.message);
    }

    try {
      const when = formatClinicDateTime(newStart);
      await createNotificationOnce({
        recipientId: targetDoctor.userId,
        type: NotificationType.APPOINTMENT_RESCHEDULED,
        title: "Appointment Rescheduled",
        message: `Appointment with ${appt.patient.name} has been rescheduled to ${when}.`,
        relatedEntityId: appt.id,
        relatedEntityType: "APPOINTMENT",
        actionUrl: `/doctor/appointments/${appt.id}`,
        idempotencyKey: `reschedule:${appt.id}:${newStart.toISOString()}:${targetDoctor.userId}`,
      });
    } catch (notifErr) {
      console.error("[reschedule] Reschedule doctor notification failed (non-blocking):", notifErr.message);
    }

    const integrations = {
      email: summarizeEmailIntegration({
        patient: patientEmailOutcome,
        doctor: doctorEmailOutcome,
      }),
      calendar: {
        ...summarizeCalendarIntegration({
          patient: patientCalOutcome,
          doctor: doctorCalOutcome,
        }),
        ...(previousDoctorCalDelete ? { previousDoctorRemoved: previousDoctorCalDelete } : {}),
      },
    };

    await recordAuditEvent({
      req,
      action: AuditAction.APPOINTMENT_RESCHEDULED,
      category: AuditCategory.APPOINTMENT,
      resourceType: "APPOINTMENT",
      resourceId: appt.id,
      targetUserId: req.user.role === "PATIENT" ? targetDoctor.userId : appt.patientId,
      metadata: {
        patientId: appt.patientId,
        previousDoctorId: appt.doctorId,
        targetDoctorId,
        previousSlotStart: appt.slotStart.toISOString(),
        newSlotStart: newStart.toISOString(),
        emailStatus: integrations.email.status,
        calendarStatus: integrations.calendar.status,
      },
    });

    return res.json({
      ...updated,
      temporalClassification: classifyAppointmentTemporal(updated),
      integrations,
    });
  }
});

function safeParse(json) {
  try {
    return json ? JSON.parse(json) : null;
  } catch {
    return null;
  }
}

export function parseFrequencyToTimesPerDay(freq = "") {
  if (typeof freq !== "string") return 1;
  const f = freq.toLowerCase().trim();
  if (f.includes("four") || f.includes("4 times") || f.includes("4x") || f.includes("qid")) return 4;
  if (f.includes("three") || f.includes("thrice") || f.includes("3 times") || f.includes("3x") || f.includes("tid")) return 3;
  if (f.includes("twice") || f.includes("2 times") || f.includes("2x") || f.includes("bid")) return 2;
  if (f.includes("once") || f.includes("1 time") || f.includes("1x") || f.includes("qd") || f.includes("daily")) return 1;

  const everyHoursMatch = f.match(/every\s+(\d+)\s*hours?/);
  if (everyHoursMatch) {
    const hours = Number(everyHoursMatch[1]);
    if (hours > 0) return Math.max(1, Math.min(24, Math.floor(24 / hours)));
  }
  const timesMatch = f.match(/(\d+)\s*(?:times|x)\s*(?:a|per|\/)?\s*day/);
  if (timesMatch) {
    return Math.max(1, Math.min(24, Number(timesMatch[1])));
  }
  return 1;
}

export function calculateDailyDoseHours(timesPerDay) {
  switch (timesPerDay) {
    case 1:
      return [9]; // 09:00 morning dose
    case 2:
      return [8, 20]; // 08:00, 20:00 (12h interval, awake)
    case 3:
      return [8, 14, 20]; // 08:00, 14:00, 20:00 (6h interval, awake)
    case 4:
      return [8, 12, 16, 20]; // 08:00, 12:00, 16:00, 20:00 (4h interval, awake)
    default: {
      if (timesPerDay <= 0) return [9];
      const startHour = 8;
      const endHour = 22;
      const step = (endHour - startHour) / (timesPerDay - 1);
      const hours = [];
      for (let i = 0; i < timesPerDay; i++) {
        hours.push(Math.round(startHour + i * step));
      }
      return hours;
    }
  }
}

export default router;
