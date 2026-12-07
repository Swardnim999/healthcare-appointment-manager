import { Router } from "express";
import prisma from "../utils/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { createNotificationOnce, NotificationType } from "../services/notifications.js";
import { formatDoctorDisplayName } from "../utils/formatters.js";
import { recordAuditEvent, AuditCategory, AuditAction } from "../services/audit.js";
import {
  clinicLocalToUtcDate,
  getClinicDateStr,
  getClinicDayBoundsUtc,
  getClinicDayKey,
  getClinicTimezone,
  getClinicTimezoneLabel,
  getZonedParts,
  isValidCalendarDateStr,
} from "../utils/timezone.js";
import { withDoctorLockTransaction } from "../utils/locking.js";

const router = Router();

export function validateSchedulePayload(workingHours, slotDurationMin) {
  if (slotDurationMin !== undefined) {
    const slotMin = Number(slotDurationMin);
    if (!Number.isInteger(slotMin) || slotMin < 10 || slotMin > 120) {
      return { valid: false, error: "Slot duration must be an integer between 10 and 120 minutes" };
    }
  }

  if (workingHours !== undefined) {
    if (!workingHours || typeof workingHours !== "object" || Array.isArray(workingHours)) {
      return { valid: false, error: "workingHours must be an object" };
    }

    const validDays = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
    let activeDayCount = 0;
    const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

    for (const [day, range] of Object.entries(workingHours)) {
      if (!validDays.includes(day)) {
        return { valid: false, error: `Invalid weekday: ${day}` };
      }
      if (range === null || range === undefined || range === false) {
        continue;
      }
      if (!Array.isArray(range) || range.length !== 2) {
        return { valid: false, error: `Working hours for ${day} must be [startTime, endTime]` };
      }
      const [start, end] = range;
      if (!timeRegex.test(start) || !timeRegex.test(end)) {
        return { valid: false, error: `Time format for ${day} must be HH:MM (e.g. 09:00)` };
      }
      const [startH, startM] = start.split(":").map(Number);
      const [endH, endM] = end.split(":").map(Number);
      const startMinutes = startH * 60 + startM;
      const endMinutes = endH * 60 + endM;
      if (startMinutes >= endMinutes) {
        return { valid: false, error: `Start time must be before end time for ${day}` };
      }
      activeDayCount++;
    }

    if (activeDayCount === 0) {
      return { valid: false, error: "At least one active working day must be configured" };
    }
  }

  return { valid: true };
}

// Authenticated: get current doctor's profile and leaves
router.get("/me", requireAuth, requireRole("DOCTOR"), async (req, res) => {
  const doctor = await prisma.doctorProfile.findUnique({
    where: { userId: req.user.id },
    include: {
      user: { select: { id: true, name: true, email: true } },
      leaves: true,
    },
  });
  if (!doctor) return res.status(404).json({ error: "Doctor profile not found" });
  res.json({
    ...doctor,
    workingHours: typeof doctor.workingHours === "string" ? JSON.parse(doctor.workingHours) : doctor.workingHours,
  });
});

// Authenticated: doctor submits a leave request
router.post("/me/leave-requests", requireAuth, requireRole("DOCTOR"), async (req, res) => {
  const { date, reason } = req.body;
  if (!date || typeof date !== "string") {
    return res.status(400).json({ error: "date (YYYY-MM-DD) is required" });
  }

  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRegex.test(date)) {
    return res.status(400).json({ error: "Invalid date format. Must be YYYY-MM-DD" });
  }

  if (!isValidCalendarDateStr(date)) {
    return res.status(400).json({ error: "Invalid calendar date" });
  }

  const today = getClinicDateStr(new Date());
  if (date < today) {
    return res.status(400).json({ error: "Cannot request leave for a past date" });
  }

  const doctor = await prisma.doctorProfile.findUnique({
    where: { userId: req.user.id },
  });
  if (!doctor) return res.status(404).json({ error: "Doctor profile not found" });

  // Reject if operational DoctorLeave already exists on that date
  const existingLeave = await prisma.doctorLeave.findUnique({
    where: { doctorId_date: { doctorId: doctor.id, date } },
  });
  if (existingLeave) {
    return res.status(409).json({ error: "An approved leave already exists for this date" });
  }

  // Reject if an active REQUESTED request already exists on that date
  const existingPending = await prisma.doctorLeaveRequest.findFirst({
    where: { doctorId: doctor.id, date, status: "REQUESTED" },
  });
  if (existingPending) {
    return res.status(409).json({ error: "A pending leave request already exists for this date" });
  }

  const leaveRequest = await prisma.doctorLeaveRequest.create({
    data: {
      doctorId: doctor.id,
      date,
      reason: reason?.trim() || null,
      status: "REQUESTED",
    },
  });

  // Notify Admins and Doctor with database-level idempotency
  try {
    const admins = await prisma.user.findMany({ where: { role: "ADMIN" } });
    const doctorName = formatDoctorDisplayName(doctor.user?.name || "Doctor");
    for (const admin of admins) {
      await createNotificationOnce({
        recipientId: admin.id,
        type: NotificationType.LEAVE_REQUESTED,
        title: "New Doctor Leave Request",
        message: `${doctorName} submitted a leave request for ${date}.${reason ? ` Reason: ${reason}` : ""}`,
        relatedEntityId: leaveRequest.id,
        relatedEntityType: "LEAVE_REQUEST",
        actionUrl: "/admin",
        idempotencyKey: `leave_request:${leaveRequest.id}:${admin.id}`,
      });
    }

    await createNotificationOnce({
      recipientId: req.user.id,
      type: NotificationType.LEAVE_REQUESTED,
      title: "Leave Request Submitted",
      message: `Your leave request for ${date} has been submitted and is pending administrator review.`,
      relatedEntityId: leaveRequest.id,
      relatedEntityType: "LEAVE_REQUEST",
      actionUrl: "/doctor/schedule",
      idempotencyKey: `leave_request:${leaveRequest.id}:${req.user.id}`,
    });
  } catch (notifErr) {
    console.error("[doctors] Leave request notifications failed (non-blocking):", notifErr.message);
  }

  await recordAuditEvent({
    req,
    action: AuditAction.LEAVE_REQUESTED,
    category: AuditCategory.LEAVE,
    resourceType: "LEAVE_REQUEST",
    resourceId: leaveRequest.id,
    metadata: {
      doctorId: doctor.id,
      date,
      reason: reason || null,
    },
  });

  res.status(201).json(leaveRequest);
});

// Authenticated: doctor lists their own leave requests
router.get("/me/leave-requests", requireAuth, requireRole("DOCTOR"), async (req, res) => {
  const doctor = await prisma.doctorProfile.findUnique({
    where: { userId: req.user.id },
  });
  if (!doctor) return res.status(404).json({ error: "Doctor profile not found" });

  const requests = await prisma.doctorLeaveRequest.findMany({
    where: { doctorId: doctor.id },
    orderBy: { createdAt: "desc" },
  });

  res.json(requests);
});

// Authenticated: doctor updates own practice schedule and slot duration
router.patch("/me/schedule", requireAuth, requireRole("DOCTOR"), async (req, res) => {
  const { workingHours, slotDurationMin } = req.body;

  const doctor = await prisma.doctorProfile.findUnique({
    where: { userId: req.user.id },
  });
  if (!doctor) return res.status(404).json({ error: "Doctor profile not found" });

  const validation = validateSchedulePayload(workingHours, slotDurationMin);
  if (!validation.valid) {
    return res.status(400).json({ error: validation.error });
  }

  const validDays = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const cleanedWorkingHours = {};
  if (workingHours) {
    for (const day of validDays) {
      if (workingHours[day] && Array.isArray(workingHours[day]) && workingHours[day].length === 2) {
        cleanedWorkingHours[day] = workingHours[day];
      }
    }
  }

  const { outsideHoursCount, updatedProfile } = await withDoctorLockTransaction([doctor.id], async (tx) => {
    // Re-read upcoming booked appointments under the doctor lock so schedule changes serialize cleanly with bookings
    const upcomingBooked = await tx.appointment.findMany({
      where: {
        doctorId: doctor.id,
        status: "BOOKED",
        slotStart: { gte: new Date() },
      },
    });

    let count = 0;
    if (workingHours) {
      for (const appt of upcomingBooked) {
        const startParts = getZonedParts(appt.slotStart);
        const endParts = getZonedParts(appt.slotEnd);
        const dayKey = startParts.weekdayKey;
        const dayHours = cleanedWorkingHours[dayKey];
        if (!dayHours) {
          count++;
        } else {
          const [startH, startM] = dayHours[0].split(":").map(Number);
          const [endH, endM] = dayHours[1].split(":").map(Number);
          const startMin = startH * 60 + startM;
          const endMin = endH * 60 + endM;
          const apptStartMin = startParts.hour * 60 + startParts.minute;
          const apptEndMin = endParts.dateStr !== startParts.dateStr
            ? 24 * 60 + endParts.hour * 60 + endParts.minute
            : endParts.hour * 60 + endParts.minute;
          if (apptStartMin < startMin || apptEndMin > endMin) {
            count++;
          }
        }
      }
    }

    const profile = await tx.doctorProfile.update({
      where: { id: doctor.id },
      data: {
        ...(slotDurationMin !== undefined && { slotDurationMin: Number(slotDurationMin) }),
        ...(workingHours !== undefined && { workingHours: JSON.stringify(cleanedWorkingHours) }),
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
        leaves: true,
      },
    });

    return { outsideHoursCount: count, updatedProfile: profile };
  });

  let warning = null;
  if (outsideHoursCount > 0) {
    warning = `Schedule updated. Note: ${outsideHoursCount} upcoming booked appointment(s) fall outside your new hours, but remain active.`;
  }

  res.json({
    ...updatedProfile,
    workingHours: typeof updatedProfile.workingHours === "string" ? JSON.parse(updatedProfile.workingHours) : updatedProfile.workingHours,
    outsideHoursCount,
    warning,
  });
});

// Public: search doctors by specialization
router.get("/", async (req, res) => {
  const { specialization } = req.query;
  const doctors = await prisma.doctorProfile.findMany({
    where: specialization
      ? { specialization: { contains: String(specialization).trim(), mode: "insensitive" } }
      : undefined,
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  res.json(doctors);
});

export function getDoctorScheduleSlots(doctor, dateStr) {
  if (!doctor || !doctor.workingHours || !isValidCalendarDateStr(dateStr)) return [];
  const workingHours = typeof doctor.workingHours === "string" ? JSON.parse(doctor.workingHours) : doctor.workingHours;
  const dayKey = getClinicDayKey(dateStr);
  const hours = workingHours[dayKey];
  if (!hours || !hours[0] || !hours[1]) return [];

  const slotMs = (doctor.slotDurationMin || 30) * 60 * 1000;
  let cursor = clinicLocalToUtcDate(dateStr, hours[0]);
  const end = clinicLocalToUtcDate(dateStr, hours[1]);

  const allSlots = [];
  while (cursor.getTime() + slotMs <= end.getTime()) {
    allSlots.push(new Date(cursor));
    cursor = new Date(cursor.getTime() + slotMs);
  }
  return allSlots;
}

export function isValidDoctorSlotTime(doctor, targetDate) {
  const target = new Date(targetDate);
  if (isNaN(target.getTime())) return false;

  const clinicDate = getClinicDateStr(target);
  const validSlots = getDoctorScheduleSlots(doctor, clinicDate);

  return validSlots.some((s) => s.getTime() === target.getTime());
}

// Public: get available slots for a doctor on a given date (YYYY-MM-DD)
router.get("/:doctorId/slots", async (req, res) => {
  const { doctorId } = req.params;
  const { date } = req.query;
  if (!date) return res.status(400).json({ error: "date query param (YYYY-MM-DD) required" });
  if (!isValidCalendarDateStr(String(date))) {
    return res.status(400).json({ error: "Invalid date format. Must be YYYY-MM-DD" });
  }

  const doctor = await prisma.doctorProfile.findUnique({ where: { id: doctorId } });
  if (!doctor) return res.status(404).json({ error: "Doctor not found" });

  // Leave check
  const onLeave = await prisma.doctorLeave.findUnique({
    where: { doctorId_date: { doctorId, date } },
  });
  if (onLeave) {
    return res.json({
      available: false,
      reason: "Doctor on leave",
      slots: [],
      clinicTimezone: getClinicTimezone(),
      clinicTimezoneLabel: getClinicTimezoneLabel(),
    });
  }

  const allSlots = getDoctorScheduleSlots(doctor, date);
  const slotMs = (doctor.slotDurationMin || 30) * 60 * 1000;

  // Exclude slots that overlap BOOKED, COMPLETED, or active HELD appointments
  const { dayStart, dayEnd } = getClinicDayBoundsUtc(date);
  const now = new Date();
  const taken = await prisma.appointment.findMany({
    where: {
      doctorId,
      slotStart: { lt: dayEnd },
      slotEnd: { gt: dayStart },
      OR: [{ status: { in: ["BOOKED", "COMPLETED"] } }, { status: "HELD", holdExpiresAt: { gt: now } }],
    },
    select: { slotStart: true, slotEnd: true },
  });

  const freeSlots = allSlots
    .filter((s) => {
      const startMs = s.getTime();
      const endMs = startMs + slotMs;
      if (startMs <= now.getTime()) return false;
      return !taken.some((t) => startMs < t.slotEnd.getTime() && endMs > t.slotStart.getTime());
    })
    .map((s) => s.toISOString());

  res.json({
    available: true,
    slots: freeSlots,
    slotDurationMin: doctor.slotDurationMin,
    clinicTimezone: getClinicTimezone(),
    clinicTimezoneLabel: getClinicTimezoneLabel(),
  });
});

export default router;
