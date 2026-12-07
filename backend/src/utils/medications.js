import { addClinicDays, getClinicDateStr, getClinicDayBoundsUtc, getClinicTimezone } from "./timezone.js";

/**
 * Parses prescription duration into a valid positive integer day count (>= 1),
 * returning null for missing, empty, non-numeric, fractional, zero, or negative values.
 */
export function parseValidDurationDays(rawDays) {
  if (rawDays === undefined || rawDays === null || rawDays === "") return null;
  if (typeof rawDays === "boolean") return null;
  const parsed = Number(rawDays);
  if (!Number.isInteger(parsed) || parsed < 1) return null;
  return parsed;
}

/**
 * Safely parses an appointment's JSON prescription field into an array.
 */
export function parsePrescriptionArray(rawPrescription) {
  if (Array.isArray(rawPrescription)) return rawPrescription;
  if (typeof rawPrescription === "string") {
    try {
      const parsed = JSON.parse(rawPrescription);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Resolves the most reliable start timestamp available for a prescription:
 * 1. Explicit item-level `prescribedAt` stamped at consultation completion
 * 2. Earliest `MedicationReminder.createdAt` linked to the appointment
 * 3. `appointment.updatedAt` on COMPLETED visits (nothing mutates COMPLETED rows post-completion)
 * 4. Historical fallback: `appointment.slotStart`, then `appointment.createdAt`
 */
export function resolvePrescriptionStartAt(prescriptionItem, appointment, earliestReminderCreatedAt = null) {
  const candidates = [
    { val: prescriptionItem?.prescribedAt, source: "prescribedAt" },
    {
      val:
        earliestReminderCreatedAt ||
        (Array.isArray(appointment?.medicationReminders) && appointment.medicationReminders[0]?.createdAt) ||
        null,
      source: "reminderCreatedAt",
    },
    {
      val: appointment?.status === "COMPLETED" ? appointment?.updatedAt : null,
      source: "completedUpdatedAt",
    },
    { val: appointment?.slotStart, source: "slotStart" },
    { val: appointment?.createdAt, source: "createdAt" },
  ];

  for (const candidate of candidates) {
    if (!candidate.val) continue;
    const dt = candidate.val instanceof Date ? candidate.val : new Date(candidate.val);
    if (!isNaN(dt.getTime())) {
      return { startAt: dt, source: candidate.source };
    }
  }

  return { startAt: null, source: "none" };
}

/**
 * Classifies a prescribed medication using clinic-timezone calendar-day semantics.
 * Example: 5-day prescription starting 2026-12-04 -> active 2026-12-04..2026-12-08;
 * expired starting 2026-12-09 (00:00 in clinic timezone).
 */
export function classifyMedicationRegimen({
  item,
  appointment,
  earliestReminderCreatedAt = null,
  now = new Date(),
  timeZone = getClinicTimezone(),
}) {
  const durationDays = parseValidDurationDays(item?.days);
  const { startAt, source } = resolvePrescriptionStartAt(item, appointment, earliestReminderCreatedAt);
  const startDateStr = startAt ? getClinicDateStr(startAt, timeZone) : null;

  if (!startDateStr || durationDays === null) {
    return {
      status: "UNKNOWN",
      isActive: false,
      isExpired: false,
      startAt: startAt ? startAt.toISOString() : null,
      startSource: source,
      startDateStr,
      endDateStr: null,
      expiresOnDateStr: null,
      regimenEndUtc: null,
      durationDays,
    };
  }

  const endDateStr = addClinicDays(startDateStr, durationDays - 1);
  const expiresOnDateStr = addClinicDays(startDateStr, durationDays);
  const regimenEndUtc = getClinicDayBoundsUtc(endDateStr, timeZone).dayEnd;
  const todayStr = getClinicDateStr(now, timeZone);

  const isExpired = todayStr > endDateStr;
  const isActive = !isExpired;

  return {
    status: isExpired ? "EXPIRED" : "ACTIVE",
    isActive,
    isExpired,
    startAt: startAt.toISOString(),
    startSource: source,
    startDateStr,
    endDateStr,
    expiresOnDateStr,
    regimenEndUtc,
    durationDays,
  };
}

export function findMatchingPrescriptionItem(prescriptionList, drugName) {
  if (!Array.isArray(prescriptionList) || !drugName) return null;
  const target = String(drugName).trim().toLowerCase();
  return (
    prescriptionList.find(
      (item) => item && typeof item.drug === "string" && item.drug.trim().toLowerCase() === target
    ) || null
  );
}

export function getMedicationReminderStalenessMs() {
  const rawMin = Number(process.env.MEDICATION_REMINDER_MAX_STALENESS_MINUTES);
  const minutes = Number.isFinite(rawMin) && rawMin >= 1 ? rawMin : 60;
  return minutes * 60 * 1000;
}

/**
 * Determines whether a pending medication reminder is valid to dispatch now:
 * - Appointment must be COMPLETED
 * - Scheduled time must not be in the future
 * - Dose must not exceed stale-reminder lag threshold (avoids firing hours late after outage)
 * - If prescription metadata exists, the prescribed duration must be valid and not ended
 */
export function shouldDispatchMedicationReminder({
  reminder,
  appointment,
  now = new Date(),
  maxStalenessMs = getMedicationReminderStalenessMs(),
  timeZone = getClinicTimezone(),
}) {
  if (!reminder || !appointment) {
    return { allowed: false, reason: "MISSING_CONTEXT" };
  }
  if (appointment.status !== "COMPLETED") {
    return { allowed: false, reason: "APPOINTMENT_NOT_COMPLETED" };
  }

  const scheduledAt = reminder.scheduledAt instanceof Date ? reminder.scheduledAt : new Date(reminder.scheduledAt);
  if (isNaN(scheduledAt.getTime())) {
    return { allowed: false, reason: "INVALID_SCHEDULED_AT" };
  }
  if (scheduledAt.getTime() > now.getTime()) {
    return { allowed: false, reason: "NOT_DUE_YET" };
  }
  if (now.getTime() - scheduledAt.getTime() > maxStalenessMs) {
    return { allowed: false, reason: "STALE_REMINDER" };
  }

  const prescriptionList = parsePrescriptionArray(appointment.prescription);
  if (prescriptionList.length > 0) {
    const matchedItem = findMatchingPrescriptionItem(prescriptionList, reminder.drugName);
    if (!matchedItem) {
      return { allowed: false, reason: "NO_MATCHING_PRESCRIPTION_ITEM" };
    }
    const lifecycle = classifyMedicationRegimen({
      item: matchedItem,
      appointment,
      earliestReminderCreatedAt: reminder.createdAt || null,
      now,
      timeZone,
    });
    if (lifecycle.status === "UNKNOWN") {
      return { allowed: false, reason: "INVALID_PRESCRIPTION_DURATION" };
    }
    if (lifecycle.status === "EXPIRED" || scheduledAt.getTime() > lifecycle.regimenEndUtc.getTime()) {
      return { allowed: false, reason: "PRESCRIPTION_PERIOD_ENDED" };
    }
  }

  return { allowed: true, reason: "DUE" };
}
