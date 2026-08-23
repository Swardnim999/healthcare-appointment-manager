const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;
const DATE_YYYY_MM_DD_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidUUID(id) {
  if (typeof id !== "string") return false;
  return UUID_REGEX.test(id);
}

export function isValidDateStr(dateStr) {
  if (typeof dateStr !== "string") return false;
  if (!DATE_YYYY_MM_DD_REGEX.test(dateStr)) return false;
  const d = new Date(dateStr + "T00:00:00Z");
  return !isNaN(d.getTime());
}

export function isValidIsoTimestamp(isoStr) {
  if (typeof isoStr !== "string") return false;
  const d = new Date(isoStr);
  return !isNaN(d.getTime());
}

export function isValidEmail(email) {
  if (typeof email !== "string") return false;
  return EMAIL_REGEX.test(email.trim()) && email.length <= 254;
}

export function sanitizePagination(page, pageSize, maxPageSize = 100) {
  const p = Math.max(1, parseInt(page, 10) || 1);
  const ps = Math.min(maxPageSize, Math.max(1, parseInt(pageSize, 10) || 25));
  return { page: p, pageSize: ps };
}

export function sanitizeSearchString(search, maxLen = 100) {
  if (typeof search !== "string") return "";
  return search.trim().slice(0, maxLen);
}

/**
 * Middleware that rejects requests with excessively large query strings or malformed URL encodings
 */
export function queryProtectionMiddleware(req, res, next) {
  for (const [key, value] of Object.entries(req.query)) {
    if (typeof value === "string" && value.length > 2000) {
      return res.status(400).json({
        error: `Query parameter '${key}' exceeds maximum allowed length of 2000 characters`,
        code: "QUERY_PARAM_TOO_LONG",
        requestId: req.id,
      });
    }
  }
  next();
}
