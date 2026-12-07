/**
 * Normalizes doctor display names for patient communications and email notifications.
 * Ensures consistent "Dr. [Name]" title without duplicating "Dr. Dr.".
 */
export function formatDoctorDisplayName(name = "") {
  if (!name || typeof name !== "string") return "Doctor";
  const cleaned = name.trim().replace(/^(dr\.\s*|dr\s+)+/i, "").trim();
  if (!cleaned) return "Doctor";
  return `Dr. ${cleaned}`;
}
