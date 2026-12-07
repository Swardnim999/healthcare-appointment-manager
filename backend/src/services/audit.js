import prisma from "../utils/db.js";

export const AuditCategory = Object.freeze({
  AUTH: "AUTH",
  APPOINTMENT: "APPOINTMENT",
  CONSULTATION: "CONSULTATION",
  CLINICAL_RECORD: "CLINICAL_RECORD",
  PRESCRIPTION: "PRESCRIPTION",
  MEDICATION: "MEDICATION",
  LEAVE: "LEAVE",
  NOTIFICATION: "NOTIFICATION",
  ADMIN: "ADMIN",
  SECURITY: "SECURITY",
  SYSTEM: "SYSTEM",
});

export const AuditAction = Object.freeze({
  // AUTH
  LOGIN_SUCCESS: "LOGIN_SUCCESS",
  LOGIN_FAILURE: "LOGIN_FAILURE",
  LOGOUT: "LOGOUT",
  REGISTER: "REGISTER",
  EMAIL_VERIFIED: "EMAIL_VERIFIED",
  VERIFICATION_RESENT: "VERIFICATION_RESENT",
  PASSWORD_RESET_REQUEST: "PASSWORD_RESET_REQUEST",
  PASSWORD_RESET_SUCCESS: "PASSWORD_RESET_SUCCESS",
  GOOGLE_LOGIN_SUCCESS: "GOOGLE_LOGIN_SUCCESS",
  GOOGLE_LOGIN_FAILURE: "GOOGLE_LOGIN_FAILURE",

  // APPOINTMENT
  APPOINTMENT_HELD: "APPOINTMENT_HELD",
  APPOINTMENT_BOOKED: "APPOINTMENT_BOOKED",
  APPOINTMENT_RESCHEDULED: "APPOINTMENT_RESCHEDULED",
  APPOINTMENT_CANCELLED: "APPOINTMENT_CANCELLED",
  APPOINTMENT_CANCELLED_BY_LEAVE: "APPOINTMENT_CANCELLED_BY_LEAVE",
  APPOINTMENT_COMPLETED: "APPOINTMENT_COMPLETED",

  // CONSULTATION & CLINICAL
  CONSULTATION_STARTED: "CONSULTATION_STARTED",
  CONSULTATION_DRAFT_SAVED: "CONSULTATION_DRAFT_SAVED",
  CONSULTATION_COMPLETED: "CONSULTATION_COMPLETED",
  CLINICAL_RECORD_ACCESSED: "CLINICAL_RECORD_ACCESSED",
  CLINICAL_RECORD_ACCESS_DENIED: "CLINICAL_RECORD_ACCESS_DENIED",

  // PRESCRIPTION & MEDICATION
  PRESCRIPTION_CREATED: "PRESCRIPTION_CREATED",
  PRESCRIPTION_UPDATED_BEFORE_COMPLETION: "PRESCRIPTION_UPDATED_BEFORE_COMPLETION",
  MEDICATION_REMINDER_DISPATCHED: "MEDICATION_REMINDER_DISPATCHED",

  // LEAVE
  LEAVE_REQUESTED: "LEAVE_REQUESTED",
  LEAVE_APPROVED: "LEAVE_APPROVED",
  LEAVE_REJECTED: "LEAVE_REJECTED",
  LEAVE_CREATED: "LEAVE_CREATED",
  LEAVE_CANCELLED: "LEAVE_CANCELLED",

  // NOTIFICATION
  NOTIFICATION_CREATED: "NOTIFICATION_CREATED",
  NOTIFICATION_READ: "NOTIFICATION_READ",
  NOTIFICATION_READ_ALL: "NOTIFICATION_READ_ALL",

  // ADMIN
  DOCTOR_CREATED: "DOCTOR_CREATED",
  DOCTOR_UPDATED: "DOCTOR_UPDATED",
  ADMIN_ACTION: "ADMIN_ACTION",

  // SECURITY & SYSTEM
  AUTHORIZATION_DENIED: "AUTHORIZATION_DENIED",
  SECURITY_ALERT: "SECURITY_ALERT",
  RATE_LIMITED: "RATE_LIMITED",
  VALIDATION_FAILED: "VALIDATION_FAILED",
  EXTERNAL_SERVICE_FAILURE: "EXTERNAL_SERVICE_FAILURE",
  SYSTEM_ERROR: "SYSTEM_ERROR",
  BACKGROUND_JOB_RUN: "BACKGROUND_JOB_RUN",
});

const SENSITIVE_KEY_REGEX = /(password|passwordhash|token|jwt|secret|accesstoken|refreshtoken|apikey|verificationtoken|resettoken|credential|auth|bearer)/i;

/**
 * Strict recursive metadata sanitizer that unconditionally removes passwords,
 * tokens, keys, hashes, and clinical raw text dumps.
 */
export function sanitizeAuditMetadata(input, depth = 0) {
  if (depth > 5) return "[Truncated: Max Depth]";
  if (input === null || input === undefined) return null;

  if (typeof input === "string") {
    // If string looks like a JWT or long credential, mask it
    if (/^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+$/.test(input) && input.length > 30) {
      return "[REDACTED_TOKEN]";
    }
    // Cap string length at 500 characters
    return input.length > 500 ? input.slice(0, 500) + "..." : input;
  }

  if (typeof input === "number" || typeof input === "boolean") {
    return input;
  }

  if (input instanceof Date) {
    return input.toISOString();
  }

  if (Array.isArray(input)) {
    return input.slice(0, 50).map((item) => sanitizeAuditMetadata(item, depth + 1));
  }

  if (typeof input === "object") {
    const clean = {};
    for (const [key, value] of Object.entries(input)) {
      if (SENSITIVE_KEY_REGEX.test(key)) {
        clean[key] = "[REDACTED]";
        continue;
      }

      // If clinical notes or full prescription texts are passed in raw metadata, summarize them
      if (key === "clinicalNotes" || key === "symptomText") {
        clean[key] = typeof value === "string" ? `[Clinical text: ${value.length} chars]` : "[Clinical text]";
        continue;
      }

      clean[key] = sanitizeAuditMetadata(value, depth + 1);
    }
    return clean;
  }

  return String(input);
}

/**
 * Authoritative audit event recorder.
 * Records application-level append-only audit events (no update/delete routes exposed in API)
 * with automated credential/secret redaction.
 * Captures actor identity, IP, user-agent, target resource, and sanitized metadata.
 */
export async function recordAuditEvent({
  req = null,
  actorId = null,
  actorRole = null,
  action,
  category,
  resourceType = null,
  resourceId = null,
  targetUserId = null,
  success = true,
  metadata = null,
}) {
  try {
    if (!action || typeof action !== "string") {
      throw new Error("Audit action is required");
    }
    if (!category || typeof category !== "string") {
      throw new Error("Audit category is required");
    }

    // Resolve actor identity
    let finalActorId = actorId;
    let finalActorRole = actorRole;

    if (req?.user) {
      if (!finalActorId) finalActorId = req.user.id;
      if (!finalActorRole) finalActorRole = req.user.role;
    }

    if (!finalActorRole) {
      finalActorRole = finalActorId ? "USER" : "SYSTEM";
    }

    // Extract network telemetry
    let ipAddress = null;
    let userAgent = null;
    if (req) {
      ipAddress =
        req.headers?.["x-forwarded-for"]?.split(",")[0]?.trim() ||
        req.socket?.remoteAddress ||
        req.ip ||
        null;
      userAgent = req.headers?.["user-agent"]?.slice(0, 255) || null;
    }

    // Sanitize metadata
    let cleanMeta = metadata ? sanitizeAuditMetadata(metadata) : null;
    if (req?.id) {
      if (!cleanMeta || typeof cleanMeta !== "object" || Array.isArray(cleanMeta)) {
        cleanMeta = { data: cleanMeta, requestId: req.id };
      } else if (!cleanMeta.requestId) {
        cleanMeta.requestId = req.id;
      }
    }
    const metadataString = cleanMeta ? JSON.stringify(cleanMeta) : null;

    const auditRow = await prisma.auditLog.create({
      data: {
        actorId: finalActorId,
        actorRole: String(finalActorRole).toUpperCase(),
        action: action.trim(),
        category: category.trim(),
        resourceType: resourceType ? String(resourceType) : null,
        resourceId: resourceId ? String(resourceId) : null,
        targetUserId: targetUserId ? String(targetUserId) : null,
        success: Boolean(success),
        metadata: metadataString,
        ipAddress,
        userAgent,
      },
    });

    return auditRow;
  } catch (err) {
    // Non-blocking resilience: audit logging failure must never corrupt or crash business transactions
    console.error("[audit] Failed to record audit log:", err.message);
    return null;
  }
}

/**
 * Convenience helper for recording security violations & authorization denials
 */
export async function recordSecurityEvent({
  req,
  action = AuditAction.AUTHORIZATION_DENIED,
  reason,
  resourceType,
  resourceId,
  targetUserId,
  metadata,
}) {
  return recordAuditEvent({
    req,
    action,
    category: AuditCategory.SECURITY,
    resourceType,
    resourceId,
    targetUserId,
    success: false,
    metadata: { reason, ...metadata },
  });
}

/**
 * Convenience helper for recording clinical record access & consultations
 */
export async function recordClinicalEvent({ req, action, resourceId, targetUserId, success = true, metadata }) {
  return recordAuditEvent({
    req,
    action,
    category: AuditCategory.CLINICAL_RECORD,
    resourceType: "APPOINTMENT",
    resourceId,
    targetUserId,
    success,
    metadata,
  });
}

/**
 * Convenience helper for recording administrative actions
 */
export async function recordAdminEvent({ req, action, resourceType, resourceId, targetUserId, success = true, metadata }) {
  return recordAuditEvent({
    req,
    action,
    category: AuditCategory.ADMIN,
    resourceType,
    resourceId,
    targetUserId,
    success,
    metadata,
  });
}

/**
 * Convenience helper for recording authentication events
 */
export async function recordAuthEvent({ req, action, actorId, actorRole = "ANONYMOUS", success = true, metadata }) {
  return recordAuditEvent({
    req,
    actorId,
    actorRole,
    action,
    category: AuditCategory.AUTH,
    resourceType: "SESSION",
    success,
    metadata,
  });
}

/**
 * Formatter for audit log rows into clean, sanitized DTOs
 */
export function formatAuditLogDTO(log) {
  if (!log) return null;
  let parsedMeta = null;
  if (log.metadata) {
    try {
      parsedMeta = JSON.parse(log.metadata);
    } catch {
      parsedMeta = log.metadata;
    }
  }

  return {
    id: log.id,
    actorId: log.actorId,
    actorName: log.actor?.name || null,
    actorEmail: log.actor?.email || null,
    actorRole: log.actorRole,
    action: log.action,
    category: log.category,
    resourceType: log.resourceType,
    resourceId: log.resourceId,
    targetUserId: log.targetUserId,
    success: Boolean(log.success),
    metadata: parsedMeta,
    ipAddress: log.ipAddress,
    userAgent: log.userAgent,
    createdAt: log.createdAt,
  };
}

/**
 * Safe, parameterized query method for Admin Security & Audit Center.
 * Validates inputs and prevents arbitrary SQL or Prisma injection.
 */
export async function getAuditLogs({
  page = 1,
  pageSize = 25,
  search = "",
  category,
  action,
  actorId,
  targetUserId,
  actorRole,
  resourceType,
  resourceId,
  success,
  startDate,
  endDate,
}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.min(Math.max(1, Number(pageSize) || 25), 100);
  const skip = (safePage - 1) * safePageSize;

  const where = {};

  if (category && category !== "ALL") {
    where.category = String(category).trim();
  }

  if (action && action !== "ALL") {
    where.action = String(action).trim();
  }

  if (actorRole && actorRole !== "ALL") {
    where.actorRole = String(actorRole).trim().toUpperCase();
  }

  if (actorId && typeof actorId === "string") {
    where.actorId = actorId.trim();
  }

  if (targetUserId && typeof targetUserId === "string") {
    where.targetUserId = targetUserId.trim();
  }

  if (resourceType && typeof resourceType === "string") {
    where.resourceType = resourceType.trim();
  }

  if (resourceId && typeof resourceId === "string") {
    where.resourceId = resourceId.trim();
  }

  if (success !== undefined && success !== "ALL" && success !== "") {
    if (success === "true" || success === true) where.success = true;
    if (success === "false" || success === false) where.success = false;
  }

  if (startDate || endDate) {
    where.createdAt = {};
    if (startDate) {
      const parsedStart = new Date(startDate);
      if (!isNaN(parsedStart.getTime())) {
        where.createdAt.gte = parsedStart;
      }
    }
    if (endDate) {
      const parsedEnd = new Date(endDate);
      if (!isNaN(parsedEnd.getTime())) {
        where.createdAt.lte = parsedEnd;
      }
    }
  }

  if (search && typeof search === "string" && search.trim()) {
    const q = search.trim();
    where.OR = [
      { action: { contains: q, mode: "insensitive" } },
      { category: { contains: q, mode: "insensitive" } },
      { actorRole: { contains: q, mode: "insensitive" } },
      { resourceType: { contains: q, mode: "insensitive" } },
      { resourceId: { contains: q, mode: "insensitive" } },
      { ipAddress: { contains: q, mode: "insensitive" } },
      { actor: { name: { contains: q, mode: "insensitive" } } },
      { actor: { email: { contains: q, mode: "insensitive" } } },
    ];
  }

  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      include: {
        actor: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
      take: safePageSize,
      skip,
    }),
    prisma.auditLog.count({ where }),
  ]);

  return {
    logs: logs.map(formatAuditLogDTO),
    pagination: {
      page: safePage,
      pageSize: safePageSize,
      total,
      totalPages: Math.ceil(total / safePageSize) || 1,
    },
  };
}

/**
 * Shared filter defining flagged security-related incidents (excludes ordinary failed password attempts
 * so failed login counts and security incident counts remain cleanly separated).
 */
export const FLAGGED_SECURITY_WHERE = {
  OR: [
    { category: AuditCategory.SECURITY },
    {
      action: {
        in: [
          AuditAction.AUTHORIZATION_DENIED,
          AuditAction.CLINICAL_RECORD_ACCESS_DENIED,
          AuditAction.SECURITY_ALERT,
          AuditAction.RATE_LIMITED,
        ],
      },
    },
  ],
};

/**
 * Calculates aggregate security statistics and 24-hour metrics with consistent definitions.
 */
export async function getAuditStatistics() {
  const now = new Date();
  const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [
    totalEvents,
    successfulEvents,
    failedEvents,
    failedLoginAttempts,
    securityEvents,
    authorizationFailures,
    clinicalRecordAccesses,
    adminActions,
    eventsLast24Hours,
    eventsLast7Days,
    recentSecurityEvents,
  ] = await Promise.all([
    prisma.auditLog.count(),
    prisma.auditLog.count({ where: { success: true } }),
    prisma.auditLog.count({ where: { success: false } }),
    prisma.auditLog.count({
      where: {
        action: { in: [AuditAction.LOGIN_FAILURE, AuditAction.GOOGLE_LOGIN_FAILURE] },
      },
    }),
    prisma.auditLog.count({ where: FLAGGED_SECURITY_WHERE }),
    prisma.auditLog.count({ where: { action: AuditAction.AUTHORIZATION_DENIED } }),
    prisma.auditLog.count({ where: { category: AuditCategory.CLINICAL_RECORD } }),
    prisma.auditLog.count({ where: { category: AuditCategory.ADMIN } }),
    prisma.auditLog.count({ where: { createdAt: { gte: twentyFourHoursAgo } } }),
    prisma.auditLog.count({ where: { createdAt: { gte: sevenDaysAgo } } }),
    prisma.auditLog.findMany({
      where: FLAGGED_SECURITY_WHERE,
      include: { actor: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
  ]);

  return {
    totalEvents,
    successfulEvents,
    failedEvents,
    failedLoginAttempts,
    securityEvents,
    flaggedSecurityEvents: securityEvents,
    authorizationFailures,
    clinicalRecordAccesses,
    adminActions,
    eventsLast24Hours,
    eventsLast7Days,
    recentSecurityEvents: recentSecurityEvents.map(formatAuditLogDTO),
  };
}
