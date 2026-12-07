import { Router } from "express";
import prisma from "../utils/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { recordAuditEvent, recordSecurityEvent, AuditCategory, AuditAction } from "../services/audit.js";
import { getClinicDayBoundsUtc, isValidCalendarDateStr } from "../utils/timezone.js";
import { resolveEffectiveAiUrgency } from "../services/llm.js";
import { classifyMedicationRegimen, resolvePrescriptionStartAt } from "../utils/medications.js";

const router = Router();

function safeParse(val) {
  if (!val) return null;
  if (typeof val === "object") return val;
  try {
    return JSON.parse(val);
  } catch {
    return null;
  }
}

/**
 * Format appointment record into a clean, sanitized clinical history DTO.
 * Guarantees zero exposure of password hashes or sensitive internal fields.
 */
function sanitizeClinicalRecord(appt) {
  const parsedPrescription = safeParse(appt.prescription) || [];
  const parsedPreVisit = safeParse(appt.preVisitSummary);
  const parsedPostVisit = safeParse(appt.postVisitSummary);
  const firstItem = Array.isArray(parsedPrescription) && parsedPrescription.length > 0 ? parsedPrescription[0] : null;
  const earliestReminder = Array.isArray(appt.medicationReminders) && appt.medicationReminders.length > 0
    ? appt.medicationReminders[0].createdAt
    : null;
  const { startAt } = resolvePrescriptionStartAt(firstItem, appt, earliestReminder);
  const medicationRegimens = appt.status === "COMPLETED" && Array.isArray(parsedPrescription)
    ? parsedPrescription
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

  return {
    id: appt.id,
    slotStart: appt.slotStart,
    slotEnd: appt.slotEnd,
    status: appt.status,
    urgency: resolveEffectiveAiUrgency(parsedPreVisit, appt.urgency),
    prescriptionStartAt: appt.status === "COMPLETED" && startAt ? startAt.toISOString() : null,
    activeMedicationCount: medicationRegimens.filter((m) => m.status === "ACTIVE").length,
    medicationRegimens,
    symptomText: appt.symptomText || "",
    doctor: appt.doctor
      ? {
          id: appt.doctor.id,
          specialization: appt.doctor.specialization,
          name: appt.doctor.user?.name || "Practitioner",
          email: appt.doctor.user?.email || "",
        }
      : null,
    patient: appt.patient
      ? {
          id: appt.patient.id,
          name: appt.patient.name,
          email: appt.patient.email,
        }
      : null,
    clinicalNotes: appt.clinicalNotes || "",
    prescription: Array.isArray(parsedPrescription) ? parsedPrescription : [],
    preVisitSummary: parsedPreVisit,
    postVisitSummary: parsedPostVisit,
    createdAt: appt.createdAt,
    updatedAt: appt.updatedAt,
  };
}

/**
 * GET /api/medical-history/patient/mine
 * Authenticated patient retrieves their own longitudinal medical history and summary stats.
 * Supports query params: search, specialty, startDate, endDate
 */
router.get("/patient/mine", requireAuth, requireRole("PATIENT"), async (req, res) => {
  const { search, specialty, startDate, endDate } = req.query;

  const whereClause = {
    patientId: req.user.id,
    status: "COMPLETED",
  };

  if (startDate || endDate) {
    whereClause.slotStart = {};
    if (startDate) {
      if (isValidCalendarDateStr(String(startDate))) {
        whereClause.slotStart.gte = getClinicDayBoundsUtc(String(startDate)).dayStart;
      } else {
        const start = new Date(startDate);
        if (!isNaN(start.getTime())) whereClause.slotStart.gte = start;
      }
    }
    if (endDate) {
      if (isValidCalendarDateStr(String(endDate))) {
        whereClause.slotStart.lte = getClinicDayBoundsUtc(String(endDate)).dayEnd;
      } else {
        const end = new Date(endDate);
        if (!isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
          whereClause.slotStart.lte = end;
        }
      }
    }
  }

  const appointments = await prisma.appointment.findMany({
    where: whereClause,
    include: {
      doctor: {
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
      },
      patient: { select: { id: true, name: true, email: true } },
      medicationReminders: { select: { createdAt: true }, orderBy: { createdAt: "asc" }, take: 1 },
    },
    orderBy: { slotStart: "desc" },
  });

  let records = appointments.map(sanitizeClinicalRecord);

  // Filter in-memory for specialty and text search (symptoms, doctor name, chief complaint, clinical notes)
  if (specialty && typeof specialty === "string" && specialty.trim()) {
    const s = specialty.trim().toLowerCase();
    records = records.filter(
      (r) => r.doctor?.specialization && r.doctor.specialization.toLowerCase().includes(s)
    );
  }

  if (search && typeof search === "string" && search.trim()) {
    const q = search.trim().toLowerCase();
    records = records.filter((r) => {
      const docName = r.doctor?.name?.toLowerCase() || "";
      const docSpec = r.doctor?.specialization?.toLowerCase() || "";
      const symptoms = r.symptomText?.toLowerCase() || "";
      const chiefComplaint = r.preVisitSummary?.chiefComplaint?.toLowerCase() || "";
      const notes = r.clinicalNotes?.toLowerCase() || "";
      const drugs = r.prescription.map((p) => (p.drug || "").toLowerCase()).join(" ");

      return (
        docName.includes(q) ||
        docSpec.includes(q) ||
        symptoms.includes(q) ||
        chiefComplaint.includes(q) ||
        notes.includes(q) ||
        drugs.includes(q)
      );
    });
  }

  // Calculate summary metrics across all completed visits
  let totalPrescriptions = 0;
  records.forEach((r) => {
    totalPrescriptions += Array.isArray(r.prescription) ? r.prescription.length : 0;
  });

  const mostRecentVisitDate = records.length > 0 ? records[0].slotStart : null;

  await recordAuditEvent({
    req,
    action: AuditAction.CLINICAL_RECORD_ACCESSED,
    category: AuditCategory.CLINICAL_RECORD,
    resourceType: "MEDICAL_RECORD",
    targetUserId: req.user.id,
    metadata: { visitCount: records.length },
  });

  res.json({
    summary: {
      totalVisits: records.length,
      totalPrescriptions,
      mostRecentVisitDate,
    },
    records,
  });
});

/**
 * GET /api/medical-history/patient/mine/:appointmentId
 * Authenticated patient retrieves single completed visit detail.
 */
router.get("/patient/mine/:appointmentId", requireAuth, requireRole("PATIENT"), async (req, res) => {
  const { appointmentId } = req.params;

  const appt = await prisma.appointment.findFirst({
    where: {
      id: appointmentId,
      patientId: req.user.id,
      status: "COMPLETED",
    },
    include: {
      doctor: {
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
      },
      patient: { select: { id: true, name: true, email: true } },
      medicationReminders: { select: { createdAt: true }, orderBy: { createdAt: "asc" }, take: 1 },
    },
  });

  if (!appt) {
    return res.status(404).json({ error: "Medical record not found or appointment not completed" });
  }

  await recordAuditEvent({
    req,
    action: AuditAction.CLINICAL_RECORD_ACCESSED,
    category: AuditCategory.CLINICAL_RECORD,
    resourceType: "APPOINTMENT",
    resourceId: appointmentId,
    targetUserId: req.user.id,
  });

  res.json(sanitizeClinicalRecord(appt));
});

/**
 * GET /api/medical-history/patient/:patientId
 * Doctor or Admin retrieves previous completed medical history for an authorized patient.
 * Strictly enforces doctor authorization: doctor must have an appointment with this patient!
 */
router.get("/patient/:patientId", requireAuth, requireRole("DOCTOR", "ADMIN"), async (req, res) => {
  const { patientId } = req.params;

  // If role is DOCTOR, verify this doctor has an appointment relation with this patient
  if (req.user.role === "DOCTOR") {
    const doctorProfile = await prisma.doctorProfile.findUnique({
      where: { userId: req.user.id },
    });
    if (!doctorProfile) {
      return res.status(403).json({ error: "Doctor profile not found" });
    }

    const hasRelation = await prisma.appointment.findFirst({
      where: {
        doctorId: doctorProfile.id,
        patientId,
        status: { in: ["BOOKED", "COMPLETED"] },
      },
    });

    if (!hasRelation) {
      await recordSecurityEvent({
        req,
        action: AuditAction.CLINICAL_RECORD_ACCESS_DENIED,
        reason: "Doctor attempted to access unrelated patient medical history",
        resourceType: "MEDICAL_RECORD",
        targetUserId: patientId,
      });
      await recordSecurityEvent({
        req,
        action: AuditAction.AUTHORIZATION_DENIED,
        reason: "Doctor unauthorized for patient record",
        resourceType: "MEDICAL_RECORD",
        targetUserId: patientId,
      });
      return res.status(403).json({
        error: "Not authorized to access medical records for this patient",
      });
    }
  }

  // Check if patient exists
  const patientUser = await prisma.user.findUnique({ where: { id: patientId } });
  if (!patientUser) {
    return res.status(404).json({ error: "Patient not found" });
  }

  // Fetch completed records for the patient
  const appointments = await prisma.appointment.findMany({
    where: {
      patientId,
      status: "COMPLETED",
    },
    include: {
      doctor: {
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
      },
      patient: { select: { id: true, name: true, email: true } },
      medicationReminders: { select: { createdAt: true }, orderBy: { createdAt: "asc" }, take: 1 },
    },
    orderBy: { slotStart: "desc" },
  });

  const records = appointments.map(sanitizeClinicalRecord);

  let totalPrescriptions = 0;
  records.forEach((r) => {
    totalPrescriptions += Array.isArray(r.prescription) ? r.prescription.length : 0;
  });

  await recordAuditEvent({
    req,
    action: AuditAction.CLINICAL_RECORD_ACCESSED,
    category: AuditCategory.CLINICAL_RECORD,
    resourceType: "MEDICAL_RECORD",
    targetUserId: patientId,
    metadata: {
      patientId,
      role: req.user.role,
      visitCount: records.length,
    },
  });

  res.json({
    summary: {
      totalVisits: records.length,
      totalPrescriptions,
      mostRecentVisitDate: records.length > 0 ? records[0].slotStart : null,
    },
    records,
  });
});

export default router;
