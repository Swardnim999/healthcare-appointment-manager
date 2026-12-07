/**
 * Formats doctor name cleanly, ensuring exactly one "Dr. " prefix without duplication.
 * Works seamlessly with both "Anjali Rao" and "Dr. Anjali Rao".
 */
export function formatDoctorName(name) {
  if (!name || typeof name !== "string") return "Doctor";
  const cleaned = name.trim().replace(/^(dr\.\s*|dr\s+)+/i, "").trim();
  if (!cleaned) return "Doctor";
  return `Dr. ${cleaned}`;
}

const DEFAULT_CLINIC_TIMEZONE = "Asia/Kolkata";

export function isValidTimeZone(tz) {
  if (typeof tz !== "string" || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

const envClinicTz = typeof import.meta !== "undefined" ? import.meta.env?.VITE_CLINIC_TIMEZONE : undefined;
let activeClinicTimezone = isValidTimeZone(envClinicTz)
  ? envClinicTz.trim()
  : DEFAULT_CLINIC_TIMEZONE;

export const CLINIC_TIMEZONE = activeClinicTimezone;

export function getClinicTimezone() {
  return activeClinicTimezone;
}

export function getClinicTimezoneLabel(timeZone = activeClinicTimezone) {
  if (timeZone === "Asia/Kolkata" || timeZone === "Asia/Calcutta") {
    return "IST";
  }
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    }).formatToParts(new Date());
    return parts.find((p) => p.type === "timeZoneName")?.value || timeZone;
  } catch {
    return timeZone;
  }
}

export const CLINIC_TIMEZONE_LABEL = getClinicTimezoneLabel(activeClinicTimezone);

/**
 * Updates the runtime clinic timezone from backend API metadata when valid,
 * aligning frontend formatting with backend slot/leave responses without extra global state.
 */
export function syncClinicTimezone(serverTimeZone) {
  if (isValidTimeZone(serverTimeZone)) {
    activeClinicTimezone = serverTimeZone.trim();
  }
  return activeClinicTimezone;
}

/**
 * Returns YYYY-MM-DD for a Date (or now) in the clinic timezone.
 */
export function getClinicDateKey(dateInput = new Date(), timeZone = activeClinicTimezone) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function getClinicTodayDateStr() {
  return getClinicDateKey(new Date(), activeClinicTimezone);
}

export function formatClinicTime(
  dateInput,
  options = { hour: "numeric", minute: "2-digit", hour12: true },
  timeZone = activeClinicTimezone
) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", { timeZone, ...options });
}

export function formatClinicDate(
  dateInput,
  options = { weekday: "short", month: "short", day: "numeric", year: "numeric" },
  timeZone = activeClinicTimezone
) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { timeZone, ...options });
}

export function formatClinicDateTime(
  dateInput,
  options = { dateStyle: "medium", timeStyle: "short" },
  timeZone = activeClinicTimezone
) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", { timeZone, ...options });
}

/**
 * Explicitly formats technical security/audit timestamps in UTC so audit logs
 * are clearly distinguished from clinic-local appointment schedules.
 */
export function formatAuditUtcTimestamp(isoString) {
  if (!isoString) return "—";
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return "—";
  return `${date.toLocaleString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  })} UTC`;
}

/**
 * Extracts 2-letter initials for a doctor, cleanly ignoring any leading "Dr." prefix.
 * e.g., "Dr. Anjali Rao" -> "AR", "Anjali Rao" -> "AR"
 */
export function getDoctorInitials(name) {
  if (!name || typeof name !== "string") return "DR";
  const cleanName = name.replace(/^dr\.?\s+/i, "").trim();
  if (!cleanName) return "DR";

  const parts = cleanName.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
