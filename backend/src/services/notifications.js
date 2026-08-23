import prisma from "../utils/db.js";

export const NotificationType = Object.freeze({
  APPOINTMENT_BOOKED: "APPOINTMENT_BOOKED",
  APPOINTMENT_RESCHEDULED: "APPOINTMENT_RESCHEDULED",
  APPOINTMENT_CANCELLED: "APPOINTMENT_CANCELLED",
  APPOINTMENT_CANCELLED_BY_LEAVE: "APPOINTMENT_CANCELLED_BY_LEAVE",
  LEAVE_REQUESTED: "LEAVE_REQUESTED",
  LEAVE_APPROVED: "LEAVE_APPROVED",
  LEAVE_REJECTED: "LEAVE_REJECTED",
  CONSULTATION_COMPLETED: "CONSULTATION_COMPLETED",
  PRESCRIPTION_ISSUED: "PRESCRIPTION_ISSUED",
  MEDICATION_REMINDER: "MEDICATION_REMINDER",
});

const VALID_TYPES = new Set(Object.values(NotificationType));

/**
 * Format notification entity into a clean, sanitized DTO.
 * Guarantees zero exposure of password hashes or credentials.
 */
export function sanitizeNotification(n) {
  if (!n) return null;
  return {
    id: n.id,
    recipientId: n.recipientId,
    type: n.type,
    title: n.title,
    message: n.message,
    relatedEntityId: n.relatedEntityId,
    relatedEntityType: n.relatedEntityType,
    actionUrl: n.actionUrl,
    isRead: Boolean(n.isRead),
    readAt: n.readAt,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

/**
 * Authoritative notification creator with database-level idempotency protection.
 * If an event with the given `idempotencyKey` has already been recorded, returns the
 * existing notification without creating duplicates.
 */
export async function createNotificationOnce({
  recipientId,
  type,
  title,
  message,
  relatedEntityId = null,
  relatedEntityType = null,
  actionUrl = null,
  idempotencyKey = null,
}) {
  if (!recipientId) throw new Error("recipientId is required for notification");
  if (!title || typeof title !== "string") throw new Error("Valid notification title is required");
  if (!message || typeof message !== "string") throw new Error("Valid notification message is required");

  if (!VALID_TYPES.has(type)) {
    throw new Error(`Invalid notification type: ${type}`);
  }

  // Idempotency check
  if (idempotencyKey) {
    const existing = await prisma.notification.findUnique({
      where: { idempotencyKey },
    });
    if (existing) {
      return sanitizeNotification(existing);
    }
  }

  try {
    const created = await prisma.notification.create({
      data: {
        recipientId,
        type,
        title: title.trim(),
        message: message.trim(),
        relatedEntityId: relatedEntityId ? String(relatedEntityId) : null,
        relatedEntityType: relatedEntityType ? String(relatedEntityType) : null,
        actionUrl: actionUrl ? String(actionUrl) : null,
        idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
        isRead: false,
      },
    });
    return sanitizeNotification(created);
  } catch (err) {
    // Graceful recovery from unique constraint race condition on idempotencyKey
    if (idempotencyKey && err.code === "P2002") {
      const existing = await prisma.notification.findUnique({
        where: { idempotencyKey },
      });
      if (existing) return sanitizeNotification(existing);
    }
    console.error("[notification] failed to create notification:", err);
    throw err;
  }
}

/**
 * Compatibility alias
 */
export async function createNotification(params) {
  return createNotificationOnce(params);
}

/**
 * Fetch paginated list of notifications for a user, ordered newest first.
 */
export async function getNotificationsForUser({
  userId,
  isRead = undefined,
  limit = 20,
  offset = 0,
}) {
  if (!userId) throw new Error("userId is required");

  const safeLimit = Math.min(Math.max(1, Number(limit) || 20), 100);
  const safeOffset = Math.max(0, Number(offset) || 0);

  const whereClause = { recipientId: userId };
  if (typeof isRead === "boolean") {
    whereClause.isRead = isRead;
  }

  const [notifications, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: whereClause,
      orderBy: { createdAt: "desc" },
      take: safeLimit,
      skip: safeOffset,
    }),
    prisma.notification.count({ where: whereClause }),
    prisma.notification.count({
      where: { recipientId: userId, isRead: false },
    }),
  ]);

  return {
    notifications: notifications.map(sanitizeNotification),
    total,
    unreadCount,
    limit: safeLimit,
    offset: safeOffset,
  };
}

/**
 * Fetch unread notification count for a user.
 */
export async function getUnreadCount(userId) {
  if (!userId) throw new Error("userId is required");
  return prisma.notification.count({
    where: { recipientId: userId, isRead: false },
  });
}

/**
 * Mark a single notification as read, strictly validating user ownership.
 */
export async function markAsRead({ notificationId, userId }) {
  if (!notificationId || !userId) throw new Error("notificationId and userId are required");

  const notif = await prisma.notification.findUnique({
    where: { id: notificationId },
  });

  if (!notif) return null;
  if (notif.recipientId !== userId) {
    const error = new Error("Not authorized to modify this notification");
    error.status = 403;
    throw error;
  }

  if (notif.isRead) {
    return sanitizeNotification(notif);
  }

  const updated = await prisma.notification.update({
    where: { id: notificationId },
    data: {
      isRead: true,
      readAt: new Date(),
    },
  });

  return sanitizeNotification(updated);
}

/**
 * Mark all unread notifications as read for a given user.
 */
export async function markAllAsRead(userId) {
  if (!userId) throw new Error("userId is required");

  const now = new Date();
  const res = await prisma.notification.updateMany({
    where: {
      recipientId: userId,
      isRead: false,
    },
    data: {
      isRead: true,
      readAt: now,
    },
  });

  return { updatedCount: res.count };
}
