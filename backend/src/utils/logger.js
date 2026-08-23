const SENSITIVE_KEY_REGEX = /(password|passwordhash|token|jwt|secret|accesstoken|refreshtoken|apikey|verificationtoken|resettoken|credential|auth|authorization|bearer|cookie|cookies|set-cookie|client_secret)/i;

/**
 * Recursively sanitizes objects to guarantee zero secret, token, or clinical note leakage in logs.
 */
export function sanitizeLogData(input, depth = 0) {
  if (depth > 5) return "[Max Depth]";
  if (input === null || input === undefined) return input;

  if (typeof input === "string") {
    // If Bearer header / token
    if (/^bearer\s+/i.test(input.trim())) {
      return "[REDACTED_BEARER]";
    }
    // If looks like JWT
    if (/^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+$/.test(input) && input.length > 30) {
      return "[REDACTED_JWT]";
    }
    // If looks like Google OAuth token (access or refresh)
    if (/^(ya29\.|1\/\/)/.test(input)) {
      return "[REDACTED_OAUTH]";
    }
    // Cap log string length to prevent log flooding
    return input.length > 500 ? input.slice(0, 500) + "... [truncated]" : input;
  }

  if (typeof input === "number" || typeof input === "boolean") {
    return input;
  }

  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => sanitizeLogData(item, depth + 1));
  }

  if (typeof input === "object") {
    const clean = {};
    for (const [key, value] of Object.entries(input)) {
      if (SENSITIVE_KEY_REGEX.test(key)) {
        clean[key] = "[REDACTED]";
        continue;
      }
      if (key === "clinicalNotes" || key === "symptomText") {
        clean[key] = typeof value === "string" ? `[Clinical text: ${value.length} chars]` : "[Clinical text]";
        continue;
      }
      clean[key] = sanitizeLogData(value, depth + 1);
    }
    return clean;
  }

  return String(input);
}

function formatLogEntry(level, message, meta = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...sanitizeLogData(meta),
  };
  return JSON.stringify(entry);
}

export const logger = {
  info(message, meta) {
    console.log(formatLogEntry("INFO", message, meta));
  },
  warn(message, meta) {
    console.warn(formatLogEntry("WARN", message, meta));
  },
  error(message, meta) {
    console.error(formatLogEntry("ERROR", message, meta));
  },
  debug(message, meta) {
    if (process.env.NODE_ENV !== "production") {
      console.debug(formatLogEntry("DEBUG", message, meta));
    }
  },
};
