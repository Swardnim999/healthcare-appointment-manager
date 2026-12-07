/**
 * Authoritative timestamp-based temporal classification for appointments.
 * Uses persisted UTC instants without altering database status values.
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

  if (effectiveEndMs <= nowMs) {
    return "OVERDUE";
  }
  if (startMs <= nowMs && nowMs < effectiveEndMs) {
    return "ONGOING";
  }
  return "UPCOMING";
}
