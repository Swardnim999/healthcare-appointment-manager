const DEFAULT_CLINIC_TIMEZONE = "Asia/Kolkata";
const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const CALENDAR_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

const partsFormatterCache = new Map();

function getPartsFormatter(timeZone) {
  if (!partsFormatterCache.has(timeZone)) {
    partsFormatterCache.set(
      timeZone,
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        hourCycle: "h23",
      })
    );
  }
  return partsFormatterCache.get(timeZone);
}

/**
 * Checks whether a string is a valid IANA timezone identifier.
 */
export function isValidTimeZone(tz) {
  if (typeof tz !== "string" || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns the configured authoritative clinic timezone (defaults to Asia/Kolkata).
 */
export function getClinicTimezone() {
  const configured = process.env.CLINIC_TIMEZONE?.trim();
  if (configured && isValidTimeZone(configured)) {
    return configured;
  }
  return DEFAULT_CLINIC_TIMEZONE;
}

/**
 * Returns a concise display abbreviation for the clinic timezone.
 */
export function getClinicTimezoneLabel(timeZone = getClinicTimezone()) {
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

/**
 * Strictly validates a YYYY-MM-DD calendar date (rejects rollovers like 2026-02-30).
 */
export function isValidCalendarDateStr(dateStr) {
  if (typeof dateStr !== "string" || !CALENDAR_DATE_REGEX.test(dateStr)) {
    return false;
  }
  const [year, month, day] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Extracts calendar and clock components for a Date instant in the clinic timezone.
 */
export function getZonedParts(dateInput, timeZone = getClinicTimezone()) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(date.getTime())) {
    throw new Error("Invalid date provided to getZonedParts");
  }

  const parts = getPartsFormatter(timeZone).formatToParts(date);
  const map = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }

  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const second = Number(map.second);
  const dateStr = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const weekdayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay();

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateStr,
    weekdayKey: WEEKDAY_KEYS[weekdayIndex],
  };
}

/**
 * Returns YYYY-MM-DD for a Date instant in the clinic timezone.
 */
export function getClinicDateStr(dateInput = new Date(), timeZone = getClinicTimezone()) {
  return getZonedParts(dateInput, timeZone).dateStr;
}

/**
 * Returns lowercase 3-letter weekday key ("mon".."sun") for a YYYY-MM-DD calendar date.
 */
export function getClinicDayKey(dateStr) {
  if (!isValidCalendarDateStr(dateStr)) return null;
  const [year, month, day] = dateStr.split("-").map(Number);
  return WEEKDAY_KEYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

/**
 * Adds (or subtracts) calendar days to a YYYY-MM-DD date string using pure calendar arithmetic.
 */
export function addClinicDays(dateStr, daysToAdd) {
  if (!isValidCalendarDateStr(dateStr)) {
    throw new Error(`Invalid calendar date: ${dateStr}`);
  }
  const [year, month, day] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + Number(daysToAdd)));
  return dt.toISOString().slice(0, 10);
}

/**
 * Converts a clinic-local calendar date (YYYY-MM-DD) and time (HH:MM) into a UTC Date instant.
 */
export function clinicLocalToUtcDate(
  dateStr,
  timeStr = "00:00",
  second = 0,
  ms = 0,
  timeZone = getClinicTimezone()
) {
  if (!isValidCalendarDateStr(dateStr)) {
    throw new Error(`Invalid calendar date: ${dateStr}`);
  }
  if (!TIME_HH_MM_REGEX.test(timeStr)) {
    throw new Error(`Invalid HH:MM time: ${timeStr}`);
  }

  const [year, month, day] = dateStr.split("-").map(Number);
  const [hour, minute] = timeStr.split(":").map(Number);

  const targetWallMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  let candidateMs = targetWallMs;

  // Two-pass offset resolution handles both fixed-offset (Asia/Kolkata) and DST zones cleanly
  for (let i = 0; i < 2; i++) {
    const p = getZonedParts(candidateMs, timeZone);
    const zonedWallMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, ms);
    const diff = zonedWallMs - targetWallMs;
    if (diff === 0) break;
    candidateMs -= diff;
  }

  return new Date(candidateMs);
}

/**
 * Returns the exact UTC [dayStart, dayEnd] bounds corresponding to a clinic calendar date.
 */
export function getClinicDayBoundsUtc(dateStr, timeZone = getClinicTimezone()) {
  return {
    dayStart: clinicLocalToUtcDate(dateStr, "00:00", 0, 0, timeZone),
    dayEnd: clinicLocalToUtcDate(dateStr, "23:59", 59, 999, timeZone),
  };
}

/**
 * Formats a UTC Date instant in the clinic timezone with explicit timezone label for emails/notifications.
 */
export function formatClinicDateTime(dateInput, timeZone = getClinicTimezone()) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(date.getTime())) return "";

  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);

  return `${formatted} (${getClinicTimezoneLabel(timeZone)})`;
}
