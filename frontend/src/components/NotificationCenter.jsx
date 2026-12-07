import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { formatClinicDate } from "../utils/formatters";

function formatRelativeTime(dateString) {
  if (!dateString) return "";
  const now = new Date();
  const date = new Date(dateString);
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (diffSec < 45) return "Just now";
  if (diffSec < 3600) return `${Math.max(1, Math.floor(diffSec / 60))}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 172800) return "Yesterday";
  return formatClinicDate(date, { month: "short", day: "numeric" });
}

function getNotificationIconConfig(type) {
  switch (type) {
    case "APPOINTMENT_BOOKED":
      return {
        icon: "event_available",
        bg: "bg-primary/10 text-primary border-primary/20",
      };
    case "APPOINTMENT_RESCHEDULED":
      return {
        icon: "schedule",
        bg: "bg-amber-500/10 text-amber-600 border-amber-500/20",
      };
    case "APPOINTMENT_CANCELLED":
    case "APPOINTMENT_CANCELLED_BY_LEAVE":
      return {
        icon: "event_busy",
        bg: "bg-rose-500/10 text-rose-600 border-rose-500/20",
      };
    case "LEAVE_REQUESTED":
      return {
        icon: "pending_actions",
        bg: "bg-indigo-500/10 text-indigo-600 border-indigo-500/20",
      };
    case "LEAVE_APPROVED":
      return {
        icon: "check_circle",
        bg: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
      };
    case "LEAVE_REJECTED":
      return {
        icon: "cancel",
        bg: "bg-rose-500/10 text-rose-600 border-rose-500/20",
      };
    case "CONSULTATION_COMPLETED":
      return {
        icon: "task_alt",
        bg: "bg-teal-500/10 text-teal-600 border-teal-500/20",
      };
    case "PRESCRIPTION_ISSUED":
      return {
        icon: "medication",
        bg: "bg-purple-500/10 text-purple-600 border-purple-500/20",
      };
    case "MEDICATION_REMINDER":
      return {
        icon: "alarm",
        bg: "bg-amber-500/10 text-amber-600 border-amber-500/20",
      };
    default:
      return {
        icon: "notifications",
        bg: "bg-surface-container-high text-on-surface-variant border-outline-variant/30",
      };
  }
}

export default function NotificationCenter() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filter, setFilter] = useState("all"); // 'all' | 'unread'
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const containerRef = useRef(null);

  // Fetch unread count for badge
  async function refreshUnreadCount() {
    try {
      const res = await api("/notifications/unread-count");
      if (typeof res.unreadCount === "number") {
        setUnreadCount(res.unreadCount);
      }
    } catch {
      // Background poll failure silently swallowed
    }
  }

  // Fetch notifications list
  async function loadNotifications() {
    setLoading(true);
    try {
      const res = await api("/notifications?limit=25");
      if (res && Array.isArray(res.notifications)) {
        setNotifications(res.notifications);
        setUnreadCount(res.unreadCount || 0);
      }
    } catch (err) {
      console.error("[NotificationCenter] Failed to load notifications:", err);
    } finally {
      setLoading(false);
    }
  }

  // Mount + polling
  useEffect(() => {
    refreshUnreadCount();
    const interval = setInterval(refreshUnreadCount, 20000);
    return () => clearInterval(interval);
  }, []);

  // When popover opens, refresh full list
  useEffect(() => {
    if (open) {
      loadNotifications();
    }
  }, [open]);

  // Click outside to close
  useEffect(() => {
    function handleClickOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  // Mark single notification as read
  async function handleMarkAsRead(notif, e) {
    if (e) e.stopPropagation();
    if (notif.isRead) return;

    try {
      await api(`/notifications/${notif.id}/read`, { method: "PATCH" });
      setNotifications((prev) =>
        prev.map((n) => (n.id === notif.id ? { ...n, isRead: true, readAt: new Date().toISOString() } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch (err) {
      console.error("[NotificationCenter] Failed to mark read:", err);
    }
  }

  // Handle clicking notification item (marks read and navigates)
  async function handleItemClick(notif) {
    if (!notif.isRead) {
      await handleMarkAsRead(notif);
    }
    setOpen(false);
    if (notif.actionUrl) {
      navigate(notif.actionUrl);
    }
  }

  // Mark all as read
  async function handleMarkAllAsRead() {
    if (unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      await api("/notifications/read-all", { method: "POST" });
      setNotifications((prev) =>
        prev.map((n) => ({ ...n, isRead: true, readAt: new Date().toISOString() }))
      );
      setUnreadCount(0);
    } catch (err) {
      console.error("[NotificationCenter] Failed to mark all read:", err);
    } finally {
      setMarkingAll(false);
    }
  }

  const filteredNotifications = notifications.filter((n) => {
    if (filter === "unread") return !n.isRead;
    return true;
  });

  return (
    <div className="relative" ref={containerRef}>
      {/* Bell Trigger Button */}
      <button
        onClick={() => setOpen(!open)}
        className="relative p-2 rounded-xl text-slate-600 hover:text-teal-800 hover:bg-white/60 transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40 flex items-center justify-center"
        aria-label="Notifications"
        aria-expanded={open}
      >
        <span
          className={`material-symbols-outlined text-[22px] transition-transform ${
            open ? "scale-110 text-teal-700" : ""
          }`}
          style={{ fontVariationSettings: unreadCount > 0 ? "'FILL' 1" : "'FILL' 0" }}
        >
          notifications
        </span>

        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 min-w-[18px] h-[18px] px-1 bg-gradient-to-r from-teal-600 to-sky-600 text-white text-[10px] font-bold rounded-full flex items-center justify-center shadow-sm animate-in zoom-in-50 duration-200">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {/* Popover Dropdown */}
      {open && (
        <div
          className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-2rem)] vitalis-glass-modal rounded-2xl py-2.5 z-50 animate-in fade-in slide-in-from-top-2 duration-150 flex flex-col shadow-2xl"
          role="dialog"
          aria-label="Notification center"
        >
          {/* Header */}
          <div className="px-4 py-2 border-b border-slate-200/60 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h3 className="font-manrope font-bold text-sm text-slate-900">Notifications</h3>
              {unreadCount > 0 && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-500/15 text-teal-800 border border-teal-500/20">
                  {unreadCount} unread
                </span>
              )}
            </div>

            {unreadCount > 0 && (
              <button
                onClick={handleMarkAllAsRead}
                disabled={markingAll}
                className="text-[11px] font-semibold text-teal-700 hover:underline hover:text-teal-800 transition-colors disabled:opacity-50"
              >
                {markingAll ? "Marking..." : "Mark all as read"}
              </button>
            )}
          </div>

          {/* Filter Tabs */}
          <div className="px-4 py-1.5 flex items-center gap-1.5 border-b border-slate-200/50 bg-white/40">
            <button
              onClick={() => setFilter("all")}
              className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition-all ${
                filter === "all"
                  ? "bg-teal-600/15 text-teal-900 border border-teal-500/20 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              All ({notifications.length})
            </button>
            <button
              onClick={() => setFilter("unread")}
              className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition-all ${
                filter === "unread"
                  ? "bg-teal-600/15 text-teal-900 border border-teal-500/20 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Unread ({unreadCount})
            </button>
          </div>

          {/* List Content */}
          <div className="max-h-[380px] overflow-y-auto divide-y divide-outline-variant/15">
            {loading && notifications.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto"></div>
                <p className="text-xs text-on-surface-variant font-sans">Checking for clinic updates...</p>
              </div>
            ) : filteredNotifications.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <div className="w-10 h-10 rounded-full bg-surface-container flex items-center justify-center mx-auto text-on-surface-variant/60">
                  <span className="material-symbols-outlined text-[20px]">
                    {filter === "unread" ? "done_all" : "notifications_off"}
                  </span>
                </div>
                <p className="text-xs font-semibold text-on-surface">
                  {filter === "unread" ? "No unread notifications" : "No notifications yet"}
                </p>
                <p className="text-[11px] text-on-surface-variant max-w-[220px] mx-auto">
                  {filter === "unread"
                    ? "You are all caught up with your updates."
                    : "Appointment confirmations, reminders, and updates will appear here."}
                </p>
              </div>
            ) : (
              filteredNotifications.map((notif) => {
                const iconConfig = getNotificationIconConfig(notif.type);
                return (
                  <div
                    key={notif.id}
                    onClick={() => handleItemClick(notif)}
                    className={`p-3.5 flex items-start gap-3 transition-colors cursor-pointer text-left group ${
                      notif.isRead
                        ? "bg-surface hover:bg-surface-container-low"
                        : "bg-primary/[0.03] hover:bg-primary/[0.07]"
                    }`}
                  >
                    {/* Notification Type Icon */}
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${iconConfig.bg}`}
                    >
                      <span className="material-symbols-outlined text-[16px]">{iconConfig.icon}</span>
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1.5">
                        <p
                          className={`text-xs truncate ${
                            notif.isRead
                              ? "font-medium text-on-surface"
                              : "font-bold text-on-surface"
                          }`}
                        >
                          {notif.title}
                        </p>
                        <span className="text-[10px] text-on-surface-variant/80 shrink-0 font-sans">
                          {formatRelativeTime(notif.createdAt)}
                        </span>
                      </div>

                      <p className="text-[11px] text-on-surface-variant mt-0.5 line-clamp-2 leading-relaxed font-sans">
                        {notif.message}
                      </p>

                      {notif.actionUrl && (
                        <div className="mt-1.5 flex items-center gap-1 text-[10px] font-semibold text-primary group-hover:underline">
                          <span>View details</span>
                          <span className="material-symbols-outlined text-[12px]">arrow_forward</span>
                        </div>
                      )}
                    </div>

                    {/* Unread indicator / mark read action */}
                    {!notif.isRead && (
                      <button
                        onClick={(e) => handleMarkAsRead(notif, e)}
                        title="Mark as read"
                        className="w-5 h-5 rounded-full hover:bg-surface-container flex items-center justify-center text-primary shrink-0 opacity-80 group-hover:opacity-100 transition-opacity"
                      >
                        <span className="w-2 h-2 rounded-full bg-primary"></span>
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
