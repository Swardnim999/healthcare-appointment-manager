import { recordSecurityEvent, AuditAction } from "../services/audit.js";

class InMemoryRateLimiterStore {
  constructor() {
    this.hits = new Map();
    // Periodically clean expired buckets every 60s
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, timestamps] of this.hits.entries()) {
        const valid = timestamps.filter((t) => now - t < 900000); // 15 mins
        if (valid.length === 0) {
          this.hits.delete(key);
        } else {
          this.hits.set(key, valid);
        }
      }
    }, 60000);
    if (this.cleanupInterval.unref) {
      this.cleanupInterval.unref();
    }
  }

  increment(key, windowMs) {
    const now = Date.now();
    const windowStart = now - windowMs;
    const timestamps = this.hits.get(key) || [];
    const valid = timestamps.filter((t) => t > windowStart);
    valid.push(now);
    this.hits.set(key, valid);
    return {
      count: valid.length,
      oldestTimestamp: valid[0],
    };
  }

  decrement(key) {
    const timestamps = this.hits.get(key);
    if (timestamps && timestamps.length > 0) {
      timestamps.pop();
      if (timestamps.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, timestamps);
      }
    }
  }

  resetKey(key) {
    this.hits.delete(key);
  }

  reset() {
    this.hits.clear();
  }
}

export const defaultStore = new InMemoryRateLimiterStore();

/**
 * Extracts normalized client IP address from request headers or socket.
 */
export function getClientIp(req) {
  const forwarded = req.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "127.0.0.1";
}

/**
 * Generates an Email + IP aware bucket key for authentication attempts.
 * When email is present in body (e.g. POST /api/auth/login, /register, /resend-verification),
 * scopes brute-force tracking per specific account from that IP.
 * Falls back to IP-level scoping for non-credential or query-based auth routes.
 */
export function authKeyGenerator(req) {
  const ip = getClientIp(req);
  const rawEmail = req.body?.email;
  const email =
    typeof rawEmail === "string" && rawEmail.trim().length > 0
      ? rawEmail.trim().toLowerCase()
      : null;

  if (email) {
    return `auth:${ip}:${email}`;
  }
  return `auth:${ip}`;
}

export function createRateLimiter({
  windowMs = 60000,
  max = 100,
  message = "Too many requests. Please try again later.",
  code = "RATE_LIMIT_EXCEEDED",
  keyGenerator = (req) => getClientIp(req),
  store = defaultStore,
  skipInTest = true,
  resetOnSuccess = false,
  skipSuccessfulRequests = false,
}) {
  return async function rateLimiter(req, res, next) {
    // In test environment, skip unless test explicitly requests rate limiting simulation
    const isTest = process.env.NODE_ENV === "test" || process.env.npm_lifecycle_event === "test";
    if (isTest && skipInTest && !req.headers["x-test-rate-limit"]) {
      return next();
    }

    const key = keyGenerator(req);
    const { count, oldestTimestamp } = store.increment(key, windowMs);

    // If resetOnSuccess or skipSuccessfulRequests is enabled, hook into response completion
    if (resetOnSuccess || skipSuccessfulRequests) {
      res.on("finish", () => {
        if (res.statusCode >= 200 && res.statusCode < 400) {
          if (resetOnSuccess) {
            store.resetKey(key);
          } else if (skipSuccessfulRequests) {
            store.decrement(key);
          }
        }
      });
    }

    if (count > max) {
      const now = Date.now();
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestTimestamp + windowMs - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));

      // Record reliability/security audit event without blocking
      try {
        await recordSecurityEvent({
          req,
          action: AuditAction.RATE_LIMITED || "RATE_LIMITED",
          reason: `Rate limit of ${max} requests per ${windowMs}ms exceeded`,
          resourceType: "API_ENDPOINT",
          resourceId: req.originalUrl || req.url,
          metadata: {
            endpoint: req.originalUrl || req.url,
            hitCount: count,
            maxLimit: max,
            retryAfterSeconds,
            requestId: req.id,
          },
        });
      } catch (err) {
        // Non-blocking
      }

      return res.status(429).json({
        error: message,
        code,
        requestId: req.id,
        retryAfterSeconds,
      });
    }

    next();
  };
}

// Scoped Limiters
export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  message: "Too many authentication attempts. Please try again in 15 minutes.",
  code: "AUTH_RATE_LIMIT_EXCEEDED",
  keyGenerator: authKeyGenerator,
  resetOnSuccess: true,
});

export const adminRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: 120,
  message: "Administrative rate limit exceeded. Please wait a moment.",
  code: "ADMIN_RATE_LIMIT_EXCEEDED",
});

export const generalApiLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: 300,
  message: "Too many requests to the API. Please slow down.",
  code: "API_RATE_LIMIT_EXCEEDED",
});
