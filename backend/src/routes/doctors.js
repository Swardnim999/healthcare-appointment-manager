import { Router } from "express";
import prisma from "../utils/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { createNotificationOnce, NotificationType } from "../services/notifications.js";
import { formatDoctorDisplayName } from "../utils/formatters.js";
import { recordAuditEvent, AuditCategory, AuditAction } from "../services/audit.js";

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

  const parsedDate = new Date(date + "T00:00:00");
  if (isNaN(parsedDate.getTime())) {
    return res.status(400).json({ error: "Invalid calendar date" });
  }

  const today = new Date().toISOString().slice(0, 10);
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

  // Check if any upcoming booked appointments fall outside new schedule
  const upcomingBooked = await prisma.appointment.findMany({
    where: {
      doctorId: doctor.id,
      status: "BOOKED",
      slotStart: { gte: new Date() },
    },
  });

  let outsideHoursCount = 0;
  if (workingHours) {
    for (const appt of upcomingBooked) {
      const dayKey = appt.slotStart.toLocaleDateString("en-US", { weekday: "short" }).toLowerCase().slice(0, 3);
      const dayHours = cleanedWorkingHours[dayKey];
      if (!dayHours) {
        outsideHoursCount++;
      } else {
        const [startH, startM] = dayHours[0].split(":").map(Number);
        const [endH, endM] = dayHours[1].split(":").map(Number);
        const apptStartH = appt.slotStart.getHours();
        const apptStartM = appt.slotStart.getMinutes();
        const apptEndH = appt.slotEnd.getHours();
        const apptEndM = appt.slotEnd.getMinutes();
        const startMin = startH * 60 + startM;
        const endMin = endH * 60 + endM;
        const apptStartMin = apptStartH * 60 + apptStartM;
        const apptEndMin = apptEndH * 60 + apptEndM;
        if (apptStartMin < startMin || apptEndMin > endMin) {
          outsideHoursCount++;
        }
      }
    }
  }

  const updatedProfile = await prisma.doctorProfile.update({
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
      ? { specialization: { contains: specialization } }
      : undefined,
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  res.json(doctors);
});

export function getDoctorScheduleSlots(doctor, dateStr) {
  if (!doctor || !doctor.workingHours) return [];
  const workingHours = typeof doctor.workingHours === "string" ? JSON.parse(doctor.workingHours) : doctor.workingHours;
  const dayKey = new Date(dateStr + "T00:00:00").toLocaleDateString("en-US", { weekday: "short" }).toLowerCase().slice(0, 3);
  const hours = workingHours[dayKey];
  if (!hours || !hours[0] || !hours[1]) return [];

  const [startH, startM] = hours[0].split(":").map(Number);
  const [endH, endM] = hours[1].split(":").map(Number);
  const slotMs = (doctor.slotDurationMin || 30) * 60 * 1000;

  const dayStart = new Date(dateStr + "T00:00:00");
  let cursor = new Date(dayStart);
  cursor.setHours(startH, startM, 0, 0);
  const end = new Date(dayStart);
  end.setHours(endH, endM, 0, 0);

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

  const isoDate = target.toISOString().slice(0, 10);
  const localDate = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}-${String(target.getDate()).padStart(2, "0")}`;

  const validSlotsIso = getDoctorScheduleSlots(doctor, isoDate);
  const validSlotsLocal = getDoctorScheduleSlots(doctor, localDate);

  const validTimestamps = new Set([
    ...validSlotsIso.map((s) => s.getTime()),
    ...validSlotsLocal.map((s) => s.getTime()),
  ]);

  return validTimestamps.has(target.getTime());
}

// Public: get available slots for a doctor on a given date (YYYY-MM-DD)
router.get("/:doctorId/slots", async (req, res) => {
  const { doctorId } = req.params;
  const { date } = req.query;
  if (!date) return res.status(400).json({ error: "date query param (YYYY-MM-DD) required" });

  const doctor = await prisma.doctorProfile.findUnique({ where: { id: doctorId } });
  if (!doctor) return res.status(404).json({ error: "Doctor not found" });

  // Leave check
  const onLeave = await prisma.doctorLeave.findUnique({
    where: { doctorId_date: { doctorId, date } },
  });
  if (onLeave) return res.json({ available: false, reason: "Doctor on leave", slots: [] });

  const allSlots = getDoctorScheduleSlots(doctor, date);

  // Exclude slots that are BOOKED or currently HELD-and-not-expired
  const dayStart = new Date(date + "T00:00:00");
  const dayEnd = new Date(dayStart);
  dayEnd.setHours(23, 59, 59, 999);
  const taken = await prisma.appointment.findMany({
    where: {
      doctorId,
      slotStart: { gte: dayStart, lte: dayEnd },
      OR: [{ status: { in: ["BOOKED", "COMPLETED"] } }, { status: "HELD", holdExpiresAt: { gt: new Date() } }],
    },
    select: { slotStart: true },
  });
  const takenSet = new Set(taken.map((t) => t.slotStart.toISOString()));

  const freeSlots = allSlots
    .filter((s) => !takenSet.has(s.toISOString()))
    .map((s) => s.toISOString());

  res.json({ available: true, slots: freeSlots, slotDurationMin: doctor.slotDurationMin });
});

export default router;
