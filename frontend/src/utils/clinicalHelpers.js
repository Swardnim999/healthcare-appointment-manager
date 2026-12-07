import { getClinicDateKey, getClinicTimezone } from "./formatters.js";

export function parseJsonSafe(val) {
  if (!val) return null;
  if (typeof val === "object") return val;
  if (typeof val !== "string") return null;
  try {
    return JSON.parse(val);
  } catch {
    return null;
  }
}

export function normalizeValidUrgency(urgency) {
  if (typeof urgency !== "string") return null;
  const normalized = urgency.trim().toUpperCase();
  return ["HIGH", "MEDIUM", "LOW"].includes(normalized) ? normalized : null;
}

export function isAiSummaryFallback(summary) {
  const parsed = parseJsonSafe(summary);
  return Boolean(parsed?._aiFailed);
}

/**
 * Classifies an appointment's pre-visit AI urgency without inventing fallback values.
 * Historical rows containing `_aiFailed: true` are always treated as unassessed even if
 * an older backend version persisted `urgency: "MEDIUM"`.
 */
export function getAiUrgencyInfo(appointmentOrPreVisit) {
  const isAppointmentObj =
    appointmentOrPreVisit &&
    typeof appointmentOrPreVisit === "object" &&
    ("preVisitSummary" in appointmentOrPreVisit || "status" in appointmentOrPreVisit || "slotStart" in appointmentOrPreVisit);

  const preVisit = isAppointmentObj
    ? parseJsonSafe(appointmentOrPreVisit?.preVisitSummary)
    : parseJsonSafe(appointmentOrPreVisit);

  const storedUrgency = isAppointmentObj ? appointmentOrPreVisit?.urgency : null;
  const isFallback = Boolean(preVisit?._aiFailed);

  if (isFallback) {
    return {
      isAssessed: false,
      isFallback: true,
      urgency: null,
      shortLabel: "AI Assessment Unavailable",
      fullLabel: "AI assessment unavailable — clinician review required.",
      badgeClass: "bg-slate-200/80 text-slate-800 border-slate-300",
    };
  }

  const validUrgency = normalizeValidUrgency(
    preVisit?.urgency !== undefined && preVisit?.urgency !== null ? preVisit.urgency : storedUrgency
  );

  if (!validUrgency) {
    return {
      isAssessed: false,
      isFallback: false,
      urgency: null,
      shortLabel: "Clinician Review Required",
      fullLabel: "AI assessment unavailable — clinician review required.",
      badgeClass: "bg-slate-200/80 text-slate-800 border-slate-300",
    };
  }

  const styleMap = {
    HIGH: {
      shortLabel: "AI-Assessed: HIGH",
      fullLabel: "AI-Assessed Urgency: HIGH",
      badgeClass: "bg-red-500/15 text-red-900 border-red-500/25",
    },
    MEDIUM: {
      shortLabel: "AI-Assessed: MEDIUM",
      fullLabel: "AI-Assessed Urgency: MEDIUM",
      badgeClass: "bg-amber-500/15 text-amber-950 border-amber-500/25",
    },
    LOW: {
      shortLabel: "AI-Assessed: LOW",
      fullLabel: "AI-Assessed Urgency: LOW",
      badgeClass: "bg-emerald-500/15 text-emerald-900 border-emerald-500/25",
    },
  };

  return {
    isAssessed: true,
    isFallback: false,
    urgency: validUrgency,
    ...styleMap[validUrgency],
  };
}

export function parseValidDurationDays(rawDays) {
  if (rawDays === undefined || rawDays === null || rawDays === "") return null;
  if (typeof rawDays === "boolean") return null;
  const parsed = Number(rawDays);
  if (!Number.isInteger(parsed) || parsed < 1) return null;
  return parsed;
}

export function addClinicDays(dateStr, daysToAdd) {
  if (typeof dateStr !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [year, month, day] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + Number(daysToAdd)));
  return dt.toISOString().slice(0, 10);
}

export function resolvePrescriptionStartAt(item, appointment) {
  const candidates = [
    { val: item?.prescribedAt, source: "prescribedAt" },
    { val: appointment?.prescriptionStartAt, source: appointment?.prescriptionStartSource || "server" },
    { val: appointment?.status === "COMPLETED" ? appointment?.updatedAt : null, source: "completedUpdatedAt" },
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

export function classifyMedicationRegimen({ item, appointment, now = new Date(), timeZone = getClinicTimezone() }) {
  const durationDays = parseValidDurationDays(item?.days);
  const { startAt, source } = resolvePrescriptionStartAt(item, appointment);
  const startDateStr = startAt ? getClinicDateKey(startAt, timeZone) : null;

  if (!startDateStr || durationDays === null) {
    return {
      status: "UNKNOWN",
      isActive: false,
      isExpired: false,
      startAt,
      startDateStr,
      endDateStr: null,
      expiresOnDateStr: null,
      durationDays,
      startSource: source,
    };
  }

  const endDateStr = addClinicDays(startDateStr, durationDays - 1);
  const expiresOnDateStr = addClinicDays(startDateStr, durationDays);
  const todayStr = getClinicDateKey(now, timeZone);
  const isExpired = todayStr > endDateStr;

  return {
    status: isExpired ? "EXPIRED" : "ACTIVE",
    isActive: !isExpired,
    isExpired,
    startAt,
    startDateStr,
    endDateStr,
    expiresOnDateStr,
    durationDays,
    startSource: source,
  };
}

/**
 * Extracts and classifies all medication entries across COMPLETED consultations into
 * active, expired (past regimen), and unknown-duration buckets without modifying records.
 */
export function extractClassifiedMedications(appointments = [], now = new Date()) {
  const all = [];

  appointments.forEach((appt) => {
    if (appt?.status !== "COMPLETED") return;

    const prescList = parseJsonSafe(appt.prescription);
    const structuredList = Array.isArray(prescList) ? prescList : [];
    const postVisit = parseJsonSafe(appt.postVisitSummary);

    if (structuredList.length > 0) {
      structuredList.forEach((p, idx) => {
        if (!p || !p.drug) return;
        const lifecycle = classifyMedicationRegimen({ item: p, appointment: appt, now });
        const instructions = `${p.dose ? `${p.dose} • ` : ""}${p.frequency || "As directed"}${
          lifecycle.durationDays ? ` for ${lifecycle.durationDays} day${lifecycle.durationDays === 1 ? "" : "s"}` : ""
        }`;
        all.push({
          id: `${appt.id}-rx-${idx}`,
          appointmentId: appt.id,
          appointment: appt,
          drug: p.drug,
          dose: p.dose || "",
          frequency: p.frequency || "",
          days: lifecycle.durationDays,
          instructions,
          lifecycle,
        });
      });
    } else if (Array.isArray(postVisit?.medicationSchedule)) {
      postVisit.medicationSchedule.forEach((item, idx) => {
        if (!item || !item.drug) return;
        const lifecycle = classifyMedicationRegimen({ item, appointment: appt, now });
        all.push({
          id: `${appt.id}-sched-${idx}`,
          appointmentId: appt.id,
          appointment: appt,
          drug: item.drug,
          dose: "",
          frequency: "",
          days: lifecycle.durationDays,
          instructions: item.instructions || "As directed by physician",
          lifecycle,
        });
      });
    }
  });

  return {
    all,
    active: all.filter((m) => m.lifecycle.status === "ACTIVE"),
    expired: all.filter((m) => m.lifecycle.status === "EXPIRED"),
    unknown: all.filter((m) => m.lifecycle.status === "UNKNOWN"),
  };
}

/**
 * Authoritative client-side temporal classification using stored UTC timestamps.
 */
export function classifyAppointmentTemporal(appointment, now = new Date()) {
  if (!appointment || !appointment.status) return "UNKNOWN";
  if (appointment.status !== "BOOKED") {
    return appointment.status;
  }

  const nowMs = new Date(now).getTime();
  const startMs = appointment.slotStart ? new Date(appointment.slotStart).getTime() : NaN;
  const endMs = appointment.slotEnd ? new Date(appointment.slotEnd).getTime() : startMs;

  if (!Number.isFinite(nowMs) || !Number.isFinite(startMs)) {
    return "BOOKED";
  }

  const effectiveEndMs = Number.isFinite(endMs) ? endMs : startMs;
  if (effectiveEndMs <= nowMs) return "OVERDUE";
  if (startMs <= nowMs && nowMs < effectiveEndMs) return "ONGOING";
  return "UPCOMING";
}

export function splitBookedAppointments(appointments = [], now = new Date()) {
  const ongoing = [];
  const upcoming = [];
  const overdue = [];

  for (const appt of appointments) {
    if (!appt || appt.status !== "BOOKED") continue;
    const cls = classifyAppointmentTemporal(appt, now);
    if (cls === "ONGOING") ongoing.push(appt);
    else if (cls === "OVERDUE") overdue.push(appt);
    else upcoming.push(appt);
  }

  const byAsc = (a, b) => new Date(a.slotStart).getTime() - new Date(b.slotStart).getTime();
  const byDesc = (a, b) => new Date(b.slotStart).getTime() - new Date(a.slotStart).getTime();

  ongoing.sort(byAsc);
  upcoming.sort(byAsc);
  overdue.sort(byDesc);

  return {
    ongoing,
    upcoming,
    activeUpcoming: [...ongoing, ...upcoming],
    overdue,
  };
}

function describeEmailOutcome(outcome) {
  const status = outcome?.status;
  if (status === "ACCEPTED") {
    return {
      status: "ACCEPTED",
      tone: "emerald",
      text: "Email notification accepted by the configured transport (inbox delivery depends on recipient mail server).",
      short: "email accepted by transport",
    };
  }
  if (status === "PARTIAL") {
    return {
      status: "PARTIAL",
      tone: "amber",
      text: "One email was accepted by transport, while another could not be sent immediately or is queued for retry.",
      short: "email partially queued/accepted",
    };
  }
  if (status === "QUEUED_FOR_RETRY") {
    return {
      status: "QUEUED_FOR_RETRY",
      tone: "amber",
      text: "Email delivery failed temporarily and is queued for automatic retry.",
      short: "email queued for retry",
    };
  }
  if (status === "UNCONFIGURED") {
    return {
      status: "UNCONFIGURED",
      tone: "slate",
      text: "SMTP transport is not configured in this environment, so no external email was sent.",
      short: "email transport not configured",
    };
  }
  return {
    status: status || "FAILED",
    tone: "amber",
    text: "Email delivery failed or status is unknown.",
    short: "email failed/unknown",
  };
}

function describeCalendarOutcome(outcome) {
  const status = outcome?.status;
  if (status === "SYNCHRONIZED") {
    return {
      status: "SYNCHRONIZED",
      tone: "emerald",
      text: "Google Calendar event synchronized.",
      short: "calendar synchronized",
    };
  }
  if (status === "PARTIAL") {
    return {
      status: "PARTIAL",
      tone: "amber",
      text: "Google Calendar synchronized only where connected/valid.",
      short: "calendar partially synchronized",
    };
  }
  if (status === "FAILED") {
    return {
      status: "FAILED",
      tone: "amber",
      text: "Google Calendar synchronization failed. Your clinic appointment remains saved.",
      short: "calendar sync failed",
    };
  }
  return {
    status: "NOT_CONNECTED",
    tone: "slate",
    text: "Google Calendar is not connected for this account.",
    short: "calendar not connected",
  };
}

/**
 * Formats truthful email + Google Calendar integration status from API responses
 * without assuming inbox delivery or silent calendar creation.
 */
export function formatIntegrationSummary(integrations, targetParty = "patient") {
  const emailParty = integrations?.email?.[targetParty] || integrations?.email;
  const calParty = integrations?.calendar?.[targetParty] || integrations?.calendar;

  const email = describeEmailOutcome(emailParty);
  const calendar = describeCalendarOutcome(calParty);

  const buildToast = (baseAction) => {
    if (!integrations) return baseAction;
    const parts = [email.short];
    if (integrations.calendar) parts.push(calendar.short);
    return `${baseAction} (${parts.join("; ")}).`;
  };

  return { email, calendar, buildToast };
}

/**
 * Computes remaining reservation hold seconds strictly from the authoritative backend
 * `holdExpiresAt` timestamp rather than a hardcoded client duration.
 */
export function getHoldRemainingSeconds(holdExpiresAt, nowMs = Date.now()) {
  if (!holdExpiresAt) return 0;
  const expiresMs = new Date(holdExpiresAt).getTime();
  if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
}

export function formatHoldCountdown(remainingSeconds) {
  const safe = Math.max(0, Math.floor(Number(remainingSeconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}


