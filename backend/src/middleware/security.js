/**
 * Security Headers & CORS validation middleware
 */

export function securityHeaders(req, res, next) {
  // Prevent MIME type sniffing
  res.setHeader("X-Content-Type-Options", "nosniff");

  // Prevent clickjacking / framing
  res.setHeader("X-Frame-Options", "SAMEORIGIN");

  // Modern XSS protection
  res.setHeader("X-XSS-Protection", "0");

  // Control referrer information
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");

  // Permissions policy to disable sensitive hardware
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");

  // Strict Transport Security (HSTS) in production
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  // Content Security Policy that supports fonts, Google OAuth, and AI endpoints
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; " +
      "img-src 'self' data: https:; " +
      "script-src 'self' 'unsafe-inline'; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "font-src 'self' https://fonts.gstatic.com data:; " +
      "connect-src 'self' https://generativelanguage.googleapis.com https://accounts.google.com https://www.googleapis.com; " +
      "frame-ancestors 'self';"
  );

  next();
}

/**
 * Validates CORS origins against configured frontend URL and allowed development hosts.
 */
export function corsOptionsDelegate(req, callback) {
  const origin = req.header("Origin");
  const isProduction = process.env.NODE_ENV === "production";
  const configuredFrontend = process.env.FRONTEND_URL || "http://localhost:5173";

  // If no origin (e.g. server-to-server, mobile app, curl, or same-origin), allow
  if (!origin) {
    return callback(null, { origin: true, credentials: true });
  }

  // Development allowed hosts
  const devAllowed = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5000",
    "http://127.0.0.1:5000",
  ];

  const allowedOrigins = isProduction
    ? [configuredFrontend]
    : [configuredFrontend, ...devAllowed];

  if (allowedOrigins.includes(origin)) {
    callback(null, {
      origin: true,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Request-ID", "X-Correlation-ID"],
      exposedHeaders: ["X-Request-ID", "Retry-After"],
    });
  } else {
    // In test or dev environment, allow unless explicitly testing CORS
    if (process.env.NODE_ENV === "test" && !req.headers["x-test-cors"]) {
      return callback(null, { origin: true, credentials: true });
    }
    const corsError = new Error("CORS origin denied by security policy");
    corsError.status = 403;
    corsError.code = "CORS_ORIGIN_DENIED";
    callback(corsError, { origin: false });
  }
}
