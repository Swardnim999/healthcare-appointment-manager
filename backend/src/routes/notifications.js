import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import {
  getNotificationsForUser,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
} from "../services/notifications.js";
import { recordAuditEvent, recordSecurityEvent, AuditCategory, AuditAction } from "../services/audit.js";

const router = Router();

/**
 * GET /api/notifications
 * Fetch paginated notifications for authenticated user.
 */
router.get("/", requireAuth, async (req, res) => {
  try {
    const { limit, offset, isRead } = req.query;
    let parsedIsRead = undefined;
    if (isRead === "true" || isRead === true) parsedIsRead = true;
    if (isRead === "false" || isRead === false) parsedIsRead = false;

    const data = await getNotificationsForUser({
      userId: req.user.id,
      isRead: parsedIsRead,
      limit,
      offset,
    });

    res.json(data);
  } catch (err) {
    console.error("[notifications route] GET / error:", err);
    res.status(500).json({ error: "Failed to retrieve notifications" });
  }
});

/**
 * GET /api/notifications/unread-count
 * Quick lightweight endpoint for header badges.
 */
router.get("/unread-count", requireAuth, async (req, res) => {
  try {
    const unreadCount = await getUnreadCount(req.user.id);
    res.json({ unreadCount });
  } catch (err) {
    console.error("[notifications route] GET /unread-count error:", err);
    res.status(500).json({ error: "Failed to retrieve unread notification count" });
  }
});

/**
 * PATCH /api/notifications/:id/read
 * Mark single notification as read with strict recipient ownership check.
 */
router.patch("/:id/read", requireAuth, async (req, res) => {
  const { id } = req.params;
  try {
    const updated = await markAsRead({ notificationId: id, userId: req.user.id });
    if (!updated) {
      return res.status(404).json({ error: "Notification not found" });
    }

    await recordAuditEvent({
      req,
      action: AuditAction.NOTIFICATION_READ,
      category: AuditCategory.NOTIFICATION,
      resourceType: "NOTIFICATION",
      resourceId: id,
      metadata: { notificationId: id },
    });

    res.json(updated);
  } catch (err) {
    if (err.status === 403) {
      await recordSecurityEvent({
        req,
        action: AuditAction.AUTHORIZATION_DENIED,
        reason: "Unauthorized attempt to mark another user notification as read",
        resourceType: "NOTIFICATION",
        resourceId: id,
      });
      return res.status(403).json({ error: err.message });
    }
    console.error("[notifications route] PATCH /:id/read error:", err);
    res.status(500).json({ error: "Failed to update notification" });
  }
});

/**
 * POST /api/notifications/read-all
 * Mark all notifications for the authenticated user as read.
 */
router.post("/read-all", requireAuth, async (req, res) => {
  try {
    const result = await markAllAsRead(req.user.id);

    await recordAuditEvent({
      req,
      action: AuditAction.NOTIFICATION_READ_ALL,
      category: AuditCategory.NOTIFICATION,
      resourceType: "NOTIFICATION",
      metadata: { updatedCount: result.count },
    });

    res.json({ success: true, ...result });
  } catch (err) {
    console.error("[notifications route] POST /read-all error:", err);
    res.status(500).json({ error: "Failed to mark notifications as read" });
  }
});

export default router;
