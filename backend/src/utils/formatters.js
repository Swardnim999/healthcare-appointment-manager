/**
 * Normalizes doctor display names for patient communications and email notifications.
 * Ensures consistent "Dr. [Name]" title without duplicating "Dr. Dr.".
 */
export function formatDoctorDisplayName(name = "") {
  if (!name || typeof name !== "string") return "Doctor";
  const trimmed = name.trim();
  if (/^dr\.?\s+/i.test(trimmed)) {
    return trimmed.replace(/^dr\.?\s+/i, "Dr. ");
  }
  return `Dr. ${trimmed}`;
}
