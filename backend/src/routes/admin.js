import { Router } from "express";
import bcrypt from "bcryptjs";
import prisma from "../utils/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { sendEmail } from "../services/email.js";
import { deleteCalendarEvent } from "../services/calendar.js";
import { validateSchedulePayload } from "./doctors.js";
import { formatDoctorDisplayName } from "../utils/formatters.js";
import { applyDoctorLeave } from "../services/leave.js";
import { createNotificationOnce, NotificationType } from "../services/notifications.js";
import {
  recordAdminEvent,
  recordAuditEvent,
  getAuditLogs,
  getAuditStatistics,
  AuditCategory,
  AuditAction,
} from "../services/audit.js";
import { getClinicDayBoundsUtc, isValidCalendarDateStr } from "../utils/timezone.js";
import { withDoctorLockTransaction } from "../utils/locking.js";
import { resolveEffectiveAiUrgency } from "../services/llm.js";
import { classifyAppointmentTemporal } from "../utils/appointmentClassification.js";

const router = Router();
router.use(requireAuth, requireRole("ADMIN"));

function safeParse(json) {
  try {
    return json ? JSON.parse(json) : null;
  } catch {
    return null;
  }
}

// Create a doctor account + profile
router.post("/doctors", async (req, res) => {
  const { name, email, password, specialization, slotDurationMin, workingHours } = req.body;
  if (!name || !email || !password || !specialization) {
    return res.status(400).json({ error: "Name, email, password, and specialization are required" });
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return res.status(409).json({ error: "Email already registered" });

  const scheduleCheck = validateSchedulePayload(workingHours, slotDurationMin);
  if (!scheduleCheck.valid) {
    return res.status(400).json({ error: scheduleCheck.error });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await prisma.user.create({
    data: { name, email, passwordHash, role: "DOCTOR", isEmailVerified: true },
  });
  const profile = await prisma.doctorProfile.create({
    data: {
      userId: user.id,
      specialization,
      slotDurationMin: slotDurationMin ? Number(slotDurationMin) : 30,
      // workingHours: {"mon":["09:00","17:00"], "tue":[...], ...}
      workingHours: JSON.stringify(workingHours || {
        mon: ["09:00", "17:00"],
        tue: ["09:00", "17:00"],
        wed: ["09:00", "17:00"],
        thu: ["09:00", "17:00"],
        fri: ["09:00", "17:00"],
      }),
    },
    include: {
      user: { select: { id: true, name: true, email: true, role: true } },
      leaves: true,
    },
  });

  await recordAdminEvent({
    req,
    action: AuditAction.DOCTOR_CREATED,
    resourceType: "DOCTOR_PROFILE",
    resourceId: profile.id,
    targetUserId: user.id,
    metadata: {
      doctorId: profile.id,
      name,
      email,
      specialization,
      slotDurationMin: profile.slotDurationMin,
    },
  });

  res.status(201).json({
    user: { id: user.id, name, email, role: "DOCTOR" },
    profile: {
      ...profile,
      workingHours: safeParse(profile.workingHours),
    },
  });
});

router.get("/doctors", async (req, res) => {
  const doctors = await prisma.doctorProfile.findMany({
    include: {
      user: { select: { id: true, name: true, email: true, role: true } },
      leaves: { orderBy: { date: "asc" } },
    },
    orderBy: { createdAt: "asc" },
  });
  res.json(doctors.map((d) => ({
    ...d,
    workingHours: safeParse(d.workingHours) || {},
  })));
});

router.patch("/doctors/:id", async (req, res) => {
  const { name, specialization, slotDurationMin, workingHours } = req.body;
  const doctorId = req.params.id;

  const scheduleCheck = validateSchedulePayload(workingHours, slotDurationMin);
  if (!scheduleCheck.valid) {
    return res.status(400).json({ error: scheduleCheck.error });
  }

  let result;
  try {
    result = await withDoctorLockTransaction([doctorId], async (tx) => {
      const existing = await tx.doctorProfile.findUnique({
        where: { id: doctorId },
        include: { user: { select: { id: true, name: true, email: true, role: true } } },
      });
      if (!existing) {
        throw new Error("DOCTOR_NOT_FOUND");
      }

      if (name && name.trim()) {
        await tx.user.update({
          where: { id: existing.userId },
          data: { name: name.trim() },
        });
      }

      const profile = await tx.doctorProfile.update({
        where: { id: doctorId },
        data: {
          ...(specialization && { specialization: specialization.trim() }),
          ...(slotDurationMin && { slotDurationMin: Number(slotDurationMin) }),
          ...(workingHours && { workingHours: JSON.stringify(workingHours) }),
        },
        include: {
          user: { select: { id: true, name: true, email: true, role: true } },
          leaves: true,
        },
      });

      return { existing, profile };
    });
  } catch (err) {
    if (err.message === "DOCTOR_NOT_FOUND") {
      return res.status(404).json({ error: "Doctor profile not found" });
    }
    throw err;
  }

  const { existing, profile } = result;
  await recordAdminEvent({
    req,
    action: AuditAction.DOCTOR_UPDATED,
    resourceType: "DOCTOR_PROFILE",
    resourceId: profile.id,
    targetUserId: existing.userId,
    metadata: {
      doctorId: profile.id,
      name: name || existing.user.name,
      specialization: profile.specialization,
      slotDurationMin: profile.slotDurationMin,
    },
  });

  res.json({
    ...profile,
    workingHours: safeParse(profile.workingHours) || {},
  });
});

/**
 * Mark a doctor on leave for a date. Any existing BOOKED appointments on
 * that date are cancelled, patients + the doctor are notified by email, and
 * calendar events are removed.
 */
router.post("/doctors/:id/leave", async (req, res) => {
  const doctorId = req.params.id;
  const { date, reason } = req.body; // YYYY-MM-DD
  if (!date) return res.status(400).json({ error: "date (YYYY-MM-DD) is required" });
  if (!isValidCalendarDateStr(String(date))) {
    return res.status(400).json({ error: "Invalid date format. Must be YYYY-MM-DD" });
  }

  try {
    const result = await applyDoctorLeave({ doctorId, date, reason });

    await recordAdminEvent({
      req,
      action: AuditAction.LEAVE_CREATED,
      resourceType: "DOCTOR_LEAVE",
      resourceId: doctorId,
      metadata: {
        doctorId,
        date,
        reason: reason || null,
        affectedAppointments: result.affectedAppointments,
      },
    });

    res.json({
      leaveMarked: true,
      affectedAppointments: result.affectedAppointments,
      invalidatedHolds: result.invalidatedHolds,
      integrations: result.integrations,
    });
  } catch (err) {
    const status = err.statusCode || 500;
    res.status(status).json({ error: err.message || "Failed to mark doctor on leave" });
  }
});

// List doctor leave requests with optional filters
router.get("/leave-requests", async (req, res) => {
  const { status, doctorId } = req.query;

  const where = {};
  if (status && status !== "ALL") {
    where.status = status;
  }
  if (doctorId && doctorId !== "ALL") {
    where.doctorId = doctorId;
  }

  const requests = await prisma.doctorLeaveRequest.findMany({
    where,
    include: {
      doctor: {
        include: {
          user: { select: { id: true, name: true, email: true, role: true } },
        },
      },
      reviewedBy: {
        select: { id: true, name: true, email: true, role: true },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  res.json(requests);
});

// Admin approves a doctor's leave request
router.post("/leave-requests/:id/approve", async (req, res) => {
  const { id } = req.params;

  const leaveRequest = await prisma.doctorLeaveRequest.findUnique({
    where: { id },
    include: {
      doctor: { include: { user: { select: { id: true, name: true, email: true } } } },
    },
  });

  if (!leaveRequest) {
    return res.status(404).json({ error: "Leave request not found" });
  }

  if (leaveRequest.status !== "REQUESTED") {
    return res.status(400).json({
      error: `Cannot approve leave request in '${leaveRequest.status}' status`,
    });
  }

  try {
    // 1. Atomically create DoctorLeave, transition affected appointments, and approve the request under doctor lock
    const leaveResult = await applyDoctorLeave({
      doctorId: leaveRequest.doctorId,
      date: leaveRequest.date,
      reason: leaveRequest.reason,
      leaveRequestId: id,
      reviewedById: req.user.id,
    });
    const updatedRequest = leaveResult.updatedRequest;

    // In-app Notification to Doctor
    try {
      await createNotificationOnce({
        recipientId: leaveRequest.doctor.userId,
        type: NotificationType.LEAVE_APPROVED,
        title: "Leave Request Approved",
        message: `Your leave request for ${leaveRequest.date} has been approved by clinic administration.`,
        relatedEntityId: leaveRequest.id,
        relatedEntityType: "LEAVE_REQUEST",
        actionUrl: "/doctor/schedule",
        idempotencyKey: `leave_approve:${leaveRequest.id}:${leaveRequest.doctor.userId}`,
      });
    } catch (notifErr) {
      console.error("[admin] Doctor leave approved notification failed (non-blocking):", notifErr.message);
    }

    await recordAdminEvent({
      req,
      action: AuditAction.LEAVE_APPROVED,
      resourceType: "LEAVE_REQUEST",
      resourceId: leaveRequest.id,
      targetUserId: leaveRequest.doctor.userId,
      metadata: {
        leaveRequestId: leaveRequest.id,
        doctorId: leaveRequest.doctorId,
        doctorUserId: leaveRequest.doctor.userId,
        date: leaveRequest.date,
        affectedAppointments: leaveResult.affectedAppointments,
      },
    });

    res.json({
      success: true,
      request: updatedRequest,
      affectedAppointments: leaveResult.affectedAppointments,
      invalidatedHolds: leaveResult.invalidatedHolds,
      integrations: leaveResult.integrations,
    });
  } catch (err) {
    console.error("[admin] Failed to approve leave request:", err);
    const status = err.statusCode || 500;
    res.status(status).json({ error: err.message || "Failed to approve leave request" });
  }
});

// Admin rejects a doctor's leave request
router.post("/leave-requests/:id/reject", async (req, res) => {
  const { id } = req.params;

  const leaveRequest = await prisma.doctorLeaveRequest.findUnique({
    where: { id },
    include: {
      doctor: { include: { user: { select: { id: true, name: true, email: true } } } },
    },
  });

  if (!leaveRequest) {
    return res.status(404).json({ error: "Leave request not found" });
  }

  if (leaveRequest.status !== "REQUESTED") {
    return res.status(400).json({
      error: `Cannot reject leave request in '${leaveRequest.status}' status`,
    });
  }

  const updatedRequest = await prisma.doctorLeaveRequest.update({
    where: { id },
    data: {
      status: "REJECTED",
      reviewedAt: new Date(),
      reviewedById: req.user.id,
    },
    include: {
      doctor: { include: { user: { select: { id: true, name: true, email: true } } } },
      reviewedBy: { select: { id: true, name: true, email: true } },
    },
  });

  // In-app Notification to Doctor
  try {
    await createNotificationOnce({
      recipientId: updatedRequest.doctor.userId,
      type: NotificationType.LEAVE_REJECTED,
      title: "Leave Request Declined",
      message: `Your leave request for ${updatedRequest.date} was declined by clinic administration.`,
      relatedEntityId: updatedRequest.id,
      relatedEntityType: "LEAVE_REQUEST",
      actionUrl: "/doctor/schedule",
      idempotencyKey: `leave_reject:${updatedRequest.id}:${updatedRequest.doctor.userId}`,
    });
  } catch (notifErr) {
    console.error("[admin] Doctor leave rejected notification failed (non-blocking):", notifErr.message);
  }

  await recordAdminEvent({
    req,
    action: AuditAction.LEAVE_REJECTED,
    resourceType: "LEAVE_REQUEST",
    resourceId: updatedRequest.id,
    targetUserId: updatedRequest.doctor.userId,
    metadata: {
      leaveRequestId: updatedRequest.id,
      doctorId: updatedRequest.doctorId,
      doctorUserId: updatedRequest.doctor.userId,
      date: updatedRequest.date,
    },
  });

  res.json({
    success: true,
    request: updatedRequest,
  });
});

// Remove a scheduled doctor leave
router.delete("/doctors/:id/leave/:leaveId", async (req, res) => {
  const { id: doctorId, leaveId } = req.params;

  let leave;
  try {
    leave = await withDoctorLockTransaction([doctorId], async (tx) => {
      const found = await tx.doctorLeave.findFirst({
        where: {
          OR: [
            { id: leaveId, doctorId },
            { date: leaveId, doctorId },
          ],
        },
      });
      if (!found) return null;
      await tx.doctorLeave.delete({ where: { id: found.id } });
      return found;
    });
  } catch (err) {
    if (err.message === "DOCTOR_NOT_FOUND") {
      return res.status(404).json({ error: "Leave record not found" });
    }
    throw err;
  }

  if (!leave) return res.status(404).json({ error: "Leave record not found" });

  await recordAdminEvent({
    req,
    action: AuditAction.LEAVE_CANCELLED,
    resourceType: "DOCTOR_LEAVE",
    resourceId: leave.id,
    metadata: {
      doctorId,
      leaveId: leave.id,
      date: leave.date,
    },
  });

  res.json({ success: true, deletedLeaveId: leave.id });
});

// Admin appointments oversight (all appointments with status, doctor, and date filters)
router.get("/appointments", async (req, res) => {
  const { status, doctorId, date, search } = req.query;

  const where = {};
  if (status && status !== "ALL") {
    where.status = { in: status.split(",").map((s) => s.trim()) };
  }
  if (doctorId && doctorId !== "ALL") {
    where.doctorId = doctorId;
  }
  if (date) {
    if (!isValidCalendarDateStr(String(date))) {
      return res.status(400).json({ error: "Invalid date filter. Must be YYYY-MM-DD" });
    }
    const { dayStart, dayEnd } = getClinicDayBoundsUtc(String(date));
    where.slotStart = { gte: dayStart, lte: dayEnd };
  }

  let appointments = await prisma.appointment.findMany({
    where,
    include: {
      doctor: { include: { user: { select: { id: true, name: true, email: true } } } },
      patient: { select: { id: true, name: true, email: true } },
    },
    orderBy: { slotStart: "desc" },
  });

  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    appointments = appointments.filter((a) => {
      const patientMatch = (a.patient?.name || "").toLowerCase().includes(q) || (a.patient?.email || "").toLowerCase().includes(q);
      const doctorMatch = (a.doctor?.user?.name || "").toLowerCase().includes(q) || (a.doctor?.specialization || "").toLowerCase().includes(q);
      const symptomMatch = (a.symptomText || "").toLowerCase().includes(q);
      return patientMatch || doctorMatch || symptomMatch;
    });
  }

  res.json(appointments.map((a) => {
    const parsedPreVisit = safeParse(a.preVisitSummary);
    return {
      ...a,
      temporalClassification: classifyAppointmentTemporal(a),
      urgency: resolveEffectiveAiUrgency(parsedPreVisit, a.urgency),
      preVisitSummary: parsedPreVisit,
      prescription: safeParse(a.prescription) || [],
      postVisitSummary: safeParse(a.postVisitSummary),
    };
  }));
});

router.get("/analytics", async (req, res) => {
  const now = new Date();
  const [
    totalPatients,
    totalDoctors,
    totalAppointments,
    byStatus,
    totalLeaves,
    upcomingCount,
    ongoingCount,
    overdueCount,
  ] = await Promise.all([
    prisma.user.count({ where: { role: "PATIENT" } }),
    prisma.user.count({ where: { role: "DOCTOR" } }),
    prisma.appointment.count(),
    prisma.appointment.groupBy({ by: ["status"], _count: true }),
    prisma.doctorLeave.count(),
    prisma.appointment.count({ where: { status: "BOOKED", slotStart: { gt: now } } }),
    prisma.appointment.count({ where: { status: "BOOKED", slotStart: { lte: now }, slotEnd: { gt: now } } }),
    prisma.appointment.count({ where: { status: "BOOKED", slotEnd: { lte: now } } }),
  ]);

  const statusMap = {};
  for (const s of byStatus) {
    statusMap[s.status] = s._count;
  }

  res.json({
    totalPatients,
    totalDoctors,
    totalAppointments,
    byStatus,
    bookedCount: statusMap.BOOKED || 0,
    upcomingCount,
    ongoingCount,
    activeQueueCount: upcomingCount + ongoingCount,
    overdueCount,
    completedCount: statusMap.COMPLETED || 0,
    cancelledCount: (statusMap.CANCELLED || 0) + (statusMap.CANCELLED_BY_LEAVE || 0),
    leaveCount: totalLeaves,
  });
});

/**
 * GET /api/admin/audit-logs
 * Secure ADMIN-only endpoint for querying the application audit log center.
 */
router.get("/audit-logs", async (req, res) => {
  try {
    const result = await getAuditLogs(req.query);
    res.json(result);
  } catch (err) {
    console.error("[admin] Failed to fetch audit logs:", err);
    res.status(500).json({ error: "Failed to retrieve audit records" });
  }
});

/**
 * GET /api/admin/audit-logs/stats
 * Secure ADMIN-only endpoint for aggregate compliance and security stats.
 */
router.get("/audit-logs/stats", async (req, res) => {
  try {
    const stats = await getAuditStatistics();
    res.json(stats);
  } catch (err) {
    console.error("[admin] Failed to fetch audit stats:", err);
    res.status(500).json({ error: "Failed to retrieve audit statistics" });
  }
});

export default router;
