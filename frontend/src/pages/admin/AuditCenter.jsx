import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { api, getUser } from "../../api";
import AdminHeader from "../../components/admin/AdminHeader.jsx";

const CATEGORIES = [
  "ALL",
  "AUTH",
  "APPOINTMENT",
  "CONSULTATION",
  "CLINICAL_RECORD",
  "PRESCRIPTION",
  "MEDICATION",
  "LEAVE",
  "NOTIFICATION",
  "ADMIN",
  "SECURITY",
  "SYSTEM",
];

const ROLES = ["ALL", "PATIENT", "DOCTOR", "ADMIN", "SYSTEM", "ANONYMOUS"];

export default function AdminAuditCenter() {
  const user = getUser();

  // Query state
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("ALL");
  const [action, setAction] = useState("ALL");
  const [actorRole, setActorRole] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  // Data state
  const [logs, setLogs] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  // Drawer / Modal state
  const [selectedLog, setSelectedLog] = useState(null);

  const fetchAuditData = useCallback(async () => {
    try {
      setError("");
      setRefreshing(true);

      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });

      if (search.trim()) params.set("search", search.trim());
      if (category !== "ALL") params.set("category", category);
      if (action !== "ALL") params.set("action", action);
      if (actorRole !== "ALL") params.set("actorRole", actorRole);
      if (statusFilter !== "ALL") params.set("success", statusFilter === "SUCCESS" ? "true" : "false");
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);

      const [logsRes, statsRes] = await Promise.all([
        api.get(`/admin/audit-logs?${params.toString()}`),
        api.get("/admin/audit-logs/stats"),
      ]);

      setLogs(logsRes.data.logs || []);
      setPagination(logsRes.data.pagination || { page: 1, pageSize: 25, total: 0, totalPages: 1 });
      setStats(statsRes.data || null);
    } catch (err) {
      console.error("Failed to load audit data:", err);
      setError(err.response?.data?.error || "Failed to load audit records");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [page, pageSize, search, category, action, actorRole, statusFilter, startDate, endDate]);

  useEffect(() => {
    fetchAuditData();
  }, [fetchAuditData]);

  // Format Helpers
  function formatTimestamp(isoString) {
    if (!isoString) return "—";
    const date = new Date(isoString);
    return date.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  function getCategoryBadgeClass(cat) {
    switch (cat) {
      case "SECURITY":
        return "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/40";
      case "AUTH":
        return "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/40";
      case "CLINICAL_RECORD":
      case "CONSULTATION":
        return "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800/40";
      case "APPOINTMENT":
        return "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/40";
      case "LEAVE":
        return "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/40";
      case "ADMIN":
        return "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800/40";
      case "NOTIFICATION":
        return "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/40";
      default:
        return "bg-surface-container text-on-surface-variant border-outline-variant/30";
    }
  }

  function getRoleBadgeClass(role) {
    switch (role) {
      case "ADMIN":
        return "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300";
      case "DOCTOR":
        return "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300";
      case "PATIENT":
        return "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300";
      case "SYSTEM":
        return "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300";
      default:
        return "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300";
    }
  }

  return (
    <div className="min-h-screen bg-transparent flex flex-col font-sans text-slate-800 antialiased">
      <AdminHeader user={user} activeTab="audit" />

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-10 py-6 sm:py-8">
        {/* Top Header & Breadcrumbs */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500 mb-1.5 font-medium">
              <Link to="/admin" className="hover:text-teal-700 transition-colors">
                Clinic Admin
              </Link>
              <span>/</span>
              <span className="text-teal-800 font-bold">Security & Audit Center</span>
            </div>
            <div className="flex items-center gap-3">
              <h1 className="font-manrope text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Security & Audit Center
              </h1>
              <span className="hidden sm:inline-flex items-center gap-1 px-3 py-1 bg-teal-500/15 text-teal-900 border border-teal-500/25 rounded-full text-[11px] font-bold shadow-xs">
                <span className="material-symbols-outlined text-[14px]">verified_user</span>
                <span>Immutable Audit Trail</span>
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 mt-1 font-medium">
              Append-only cryptographic record of security, authentication, clinical access, and administrative actions.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={fetchAuditData}
              disabled={refreshing}
              className="px-3.5 py-2 vitalis-btn-secondary rounded-xl text-xs sm:text-sm font-bold text-teal-900 transition-all flex items-center gap-2 shadow-xs disabled:opacity-50"
              title="Refresh Audit Logs"
            >
              <span className={`material-symbols-outlined text-[18px] text-teal-700 ${refreshing ? "animate-spin" : ""}`}>
                refresh
              </span>
              <span>Refresh</span>
            </button>
            <Link
              to="/admin"
              className="px-3.5 py-2 vitalis-btn-primary rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 shadow-sm"
            >
              <span className="material-symbols-outlined text-[18px]">dashboard</span>
              <span>Back to Clinic</span>
            </Link>
          </div>
        </div>

        {/* Executive Summary Cards */}
        {stats && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5 sm:gap-4 mb-6">
            <div className="p-4 rounded-2xl vitalis-glass-card shadow-xs">
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600">Total Events</span>
                <span className="material-symbols-outlined text-[20px] text-teal-700">history</span>
              </div>
              <p className="font-manrope text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                {stats.totalEvents.toLocaleString()}
              </p>
              <span className="text-[11px] text-emerald-700 font-bold flex items-center gap-0.5 mt-1">
                <span className="material-symbols-outlined text-[13px]">check_circle</span>
                <span>{stats.successfulEvents} verified safe</span>
              </span>
            </div>

            <div className="p-4 rounded-2xl vitalis-glass-card shadow-xs">
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600">Security Alerts</span>
                <span className="material-symbols-outlined text-[20px] text-red-600">security</span>
              </div>
              <p className="font-manrope text-2xl sm:text-3xl font-extrabold text-red-700 tracking-tight">
                {stats.securityEvents}
              </p>
              <span className="text-[11px] text-slate-500 font-semibold mt-1 block">
                {stats.authorizationFailures} auth denials
              </span>
            </div>

            <div className="p-4 rounded-2xl vitalis-glass-card shadow-xs">
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600">Clinical Accesses</span>
                <span className="material-symbols-outlined text-[20px] text-teal-700">medical_information</span>
              </div>
              <p className="font-manrope text-2xl sm:text-3xl font-extrabold text-teal-900 tracking-tight">
                {stats.clinicalRecordAccesses}
              </p>
              <span className="text-[11px] text-slate-500 font-medium mt-1 block">
                Tracked medical reviews
              </span>
            </div>

            <div className="p-4 rounded-2xl vitalis-glass-card shadow-xs">
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600">Admin Actions</span>
                <span className="material-symbols-outlined text-[20px] text-purple-700">admin_panel_settings</span>
              </div>
              <p className="font-manrope text-2xl sm:text-3xl font-extrabold text-purple-950 tracking-tight">
                {stats.adminActions}
              </p>
              <span className="text-[11px] text-slate-500 font-medium mt-1 block">
                Leaves & doctor updates
              </span>
            </div>

            <div className="p-4 rounded-2xl vitalis-glass-card shadow-xs col-span-2 sm:col-span-1">
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600">24h Volume</span>
                <span className="material-symbols-outlined text-[20px] text-sky-700">monitoring</span>
              </div>
              <p className="font-manrope text-2xl sm:text-3xl font-extrabold text-sky-950 tracking-tight">
                {stats.eventsLast24Hours}
              </p>
              <span className="text-[11px] text-slate-500 font-medium mt-1 block">
                {stats.eventsLast7Days} past 7 days
              </span>
            </div>
          </div>
        )}

        {/* Security Alert Banner if recent security events */}
        {stats?.recentSecurityEvents && stats.recentSecurityEvents.length > 0 && (
          <div className="mb-6 p-4 rounded-2xl bg-red-500/15 border border-red-500/25 flex items-start gap-3 shadow-xs font-medium">
            <span className="material-symbols-outlined text-red-600 text-[22px] mt-0.5 shrink-0">
              gpp_maybe
            </span>
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-red-900">
                  Recent Security Events Flagged
                </h4>
                <span className="px-2 py-0.5 bg-red-500/20 text-red-950 rounded-md text-[10px] font-bold">
                  {stats.recentSecurityEvents.length} Recent
                </span>
              </div>
              <p className="text-xs text-red-900 mt-0.5">
                The compliance monitor intercepted security/authorization exceptions. Inspect specific rows below for actor IPs and forensic metadata.
              </p>
            </div>
          </div>
        )}

        {/* Filters Card */}
        <div className="p-4 sm:p-5 rounded-3xl vitalis-glass-card shadow-sm mb-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            {/* Search */}
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                Search Audit Trail
              </label>
              <div className="relative">
                <span className="material-symbols-outlined absolute left-3.5 top-2.5 text-[18px] text-slate-400">
                  search
                </span>
                <input
                  type="text"
                  placeholder="Actor, email, action, resource..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  className="w-full pl-10 pr-3 py-2 text-xs sm:text-sm vitalis-glass-input rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none font-medium"
                />
              </div>
            </div>

            {/* Category */}
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 text-xs sm:text-sm vitalis-glass-input rounded-xl text-slate-900 focus:outline-none font-semibold cursor-pointer"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === "ALL" ? "All Categories" : cat.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </div>

            {/* Role */}
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                Actor Role
              </label>
              <select
                value={actorRole}
                onChange={(e) => {
                  setActorRole(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 text-xs sm:text-sm vitalis-glass-input rounded-xl text-slate-900 focus:outline-none font-semibold cursor-pointer"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r === "ALL" ? "All Roles" : r}
                  </option>
                ))}
              </select>
            </div>

            {/* Status */}
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                Status
              </label>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 text-xs sm:text-sm vitalis-glass-input rounded-xl text-slate-900 focus:outline-none font-semibold cursor-pointer"
              >
                <option value="ALL">All Outcomes</option>
                <option value="SUCCESS">Success Only</option>
                <option value="FAILED">Failed / Denied</option>
              </select>
            </div>

            {/* Date Range Start */}
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                From Date
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 text-xs sm:text-sm vitalis-glass-input rounded-xl text-slate-900 focus:outline-none font-semibold"
              />
            </div>
          </div>
        </div>

        {/* Audit Table */}
        <div className="vitalis-glass-card rounded-3xl overflow-hidden shadow-sm">
          {error && (
            <div className="p-4 bg-red-500/15 text-red-900 text-xs font-bold border-b border-red-500/25">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-20 text-center">
              <span className="material-symbols-outlined animate-spin text-4xl text-teal-700 mb-3">
                progress_activity
              </span>
              <p className="text-sm font-bold text-slate-600">Loading immutable audit logs...</p>
            </div>
          ) : logs.length === 0 ? (
            <div className="py-16 text-center px-4">
              <div className="w-14 h-14 rounded-2xl bg-white/50 flex items-center justify-center text-slate-400 mx-auto mb-3 border border-white/80 shadow-xs">
                <span className="material-symbols-outlined text-[28px]">search_off</span>
              </div>
              <h3 className="font-manrope font-bold text-base text-slate-900">No audit events match your filter</h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1 font-medium">
                Try clearing search terms or changing the category/status filter to view other audit entries.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse" aria-label="Audit Log Entries">
                <thead>
                  <tr className="border-b border-slate-200/60 bg-white/40 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    <th className="py-3 px-4 sm:px-6">Timestamp</th>
                    <th className="py-3 px-4">Actor</th>
                    <th className="py-3 px-3">Role</th>
                    <th className="py-3 px-3">Category</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-3">Resource</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/40 text-xs sm:text-sm font-medium">
                  {logs.map((log) => (
                    <tr
                      key={log.id}
                      onClick={() => setSelectedLog(log)}
                      className="hover:bg-white/50 cursor-pointer transition-colors group"
                    >
                      {/* Timestamp */}
                      <td className="py-3 px-4 sm:px-6 whitespace-nowrap text-slate-900 font-bold text-xs font-mono">
                        {formatTimestamp(log.createdAt)}
                      </td>

                      {/* Actor */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-lg bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-extrabold text-[10px] shrink-0">
                            {log.actorName ? log.actorName.charAt(0).toUpperCase() : "S"}
                          </div>
                          <div className="truncate max-w-[140px] sm:max-w-[180px]">
                            <span className="font-bold text-slate-900 block truncate">
                              {log.actorName || (log.actorId ? `User (${log.actorId.slice(0, 6)}...)` : "System / Anonymous")}
                            </span>
                            {log.actorEmail && (
                              <span className="text-[11px] text-slate-500 block truncate font-normal">
                                {log.actorEmail}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Role */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wide uppercase ${getRoleBadgeClass(log.actorRole)}`}>
                          {log.actorRole}
                        </span>
                      </td>

                      {/* Category */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border shadow-xs ${getCategoryBadgeClass(log.category)}`}>
                          {log.category.replace(/_/g, " ")}
                        </span>
                      </td>

                      {/* Action */}
                      <td className="py-3 px-4 font-mono text-[11px] sm:text-xs text-slate-900 font-bold">
                        {log.action}
                      </td>

                      {/* Resource */}
                      <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">
                        {log.resourceType ? (
                          <span className="font-semibold text-slate-900">
                            {log.resourceType}
                            {log.resourceId && (
                              <span className="text-slate-500 font-mono text-[11px] ml-1">
                                #{log.resourceId.slice(0, 6)}...
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      {/* Status */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        {log.success ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-emerald-500/15 text-emerald-900 border border-emerald-500/25 rounded-full text-[11px] font-bold shadow-xs">
                            <span className="material-symbols-outlined text-[13px] text-emerald-700">check_circle</span>
                            <span>Success</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-red-500/15 text-red-900 border border-red-500/25 rounded-full text-[11px] font-bold shadow-xs">
                            <span className="material-symbols-outlined text-[13px] text-red-600">cancel</span>
                            <span>Denied / Failed</span>
                          </span>
                        )}
                      </td>

                      {/* Details CTA */}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedLog(log);
                          }}
                          className="px-2.5 py-1 text-xs font-bold text-teal-900 hover:bg-teal-500/15 rounded-lg transition-colors inline-flex items-center gap-1"
                        >
                          <span>Inspect</span>
                          <span className="material-symbols-outlined text-[14px]">arrow_forward</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Bar */}
          {!loading && logs.length > 0 && (
            <div className="p-4 border-t border-slate-200/60 bg-white/40 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-slate-600 font-medium">
              <div>
                Showing <span className="font-bold text-slate-900">{(page - 1) * pageSize + 1}</span> to{" "}
                <span className="font-bold text-slate-900">
                  {Math.min(page * pageSize, pagination.total)}
                </span>{" "}
                of <span className="font-bold text-slate-900">{pagination.total.toLocaleString()}</span> immutable logs
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPage(Math.max(1, page - 1))}
                  disabled={page <= 1}
                  className="px-3 py-1.5 vitalis-btn-secondary rounded-xl text-slate-800 font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px]">chevron_left</span>
                  <span>Previous</span>
                </button>
                <span className="px-2 font-bold text-slate-800">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <button
                  onClick={() => setPage(Math.min(pagination.totalPages, page + 1))}
                  disabled={page >= pagination.totalPages}
                  className="px-3 py-1.5 vitalis-btn-secondary rounded-xl text-slate-800 font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 shadow-xs"
                >
                  <span>Next</span>
                  <span className="material-symbols-outlined text-[16px]">chevron_right</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Audit Detail Drawer Modal */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-md flex items-center justify-end animate-in fade-in duration-200"
          onClick={() => setSelectedLog(null)}
        >
          <div
            className="w-full max-w-xl h-full vitalis-glass-modal shadow-2xl border-l border-white/80 flex flex-col overflow-y-auto animate-in slide-in-from-right duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="p-6 border-b border-slate-200/60 bg-white/40 flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-teal-700 text-[20px]">lock</span>
                  <span className="text-xs font-bold uppercase tracking-wider text-teal-900">
                    Immutable Audit Record
                  </span>
                </div>
                <h3 className="font-manrope text-lg sm:text-xl font-extrabold text-slate-900 mt-1">
                  {selectedLog.action}
                </h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5 font-bold">
                  ID: {selectedLog.id}
                </p>
              </div>

              <button
                onClick={() => setSelectedLog(null)}
                className="w-8 h-8 rounded-full bg-white/60 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-white transition-colors"
                aria-label="Close"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {/* Drawer Content */}
            <div className="p-6 space-y-6 flex-1 text-xs sm:text-sm font-medium">
              {/* Event Status Banner */}
              <div
                className={`p-4 rounded-2xl border flex items-center justify-between shadow-xs ${
                  selectedLog.success
                    ? "bg-emerald-500/15 border-emerald-500/25 text-emerald-950"
                    : "bg-red-500/15 border-red-500/25 text-red-950"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-[22px]">
                    {selectedLog.success ? "verified" : "gpp_bad"}
                  </span>
                  <div>
                    <p className="font-bold text-sm">
                      {selectedLog.success ? "Action Succeeded & Verified" : "Action Failed / Denied by RBAC"}
                    </p>
                    <p className="text-[11px] opacity-80">
                      Logged at {formatTimestamp(selectedLog.createdAt)}
                    </p>
                  </div>
                </div>
                <span className={`px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider border ${getCategoryBadgeClass(selectedLog.category)}`}>
                  {selectedLog.category}
                </span>
              </div>

              {/* Core Attribution Card */}
              <div className="p-4 rounded-2xl bg-white/50 backdrop-blur-md border border-white/80 space-y-3 shadow-xs">
                <h4 className="font-manrope font-bold text-xs uppercase tracking-wider text-slate-700">
                  Actor & Network Attribution
                </h4>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Actor Identity</span>
                    <span className="font-bold text-slate-900 block mt-0.5">
                      {selectedLog.actorName || (selectedLog.actorId ? `User (${selectedLog.actorId.slice(0, 8)}...)` : "System / Anonymous")}
                    </span>
                    {selectedLog.actorEmail && (
                      <span className="text-slate-500 text-[11px]">{selectedLog.actorEmail}</span>
                    )}
                  </div>

                  <div>
                    <span className="text-slate-500 block text-[11px]">Actor Role</span>
                    <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase mt-1 ${getRoleBadgeClass(selectedLog.actorRole)}`}>
                      {selectedLog.actorRole}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-500 block text-[11px]">IP Address</span>
                    <span className="font-mono text-slate-900 block mt-0.5 font-bold">
                      {selectedLog.ipAddress || "::1 (Local / Internal)"}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-500 block text-[11px]">Target User ID</span>
                    <span className="font-mono text-slate-900 block mt-0.5 truncate font-bold">
                      {selectedLog.targetUserId || "None"}
                    </span>
                  </div>
                </div>

                {selectedLog.userAgent && (
                  <div className="pt-2 border-t border-slate-200/60">
                    <span className="text-slate-500 block text-[11px]">Client User Agent</span>
                    <span className="text-[11px] text-slate-700 font-mono break-all block mt-0.5">
                      {selectedLog.userAgent}
                    </span>
                  </div>
                )}
              </div>

              {/* Resource Attribution Card */}
              <div className="p-4 rounded-2xl bg-white/50 backdrop-blur-md border border-white/80 space-y-3 shadow-xs">
                <h4 className="font-manrope font-bold text-xs uppercase tracking-wider text-slate-700">
                  Target Resource
                </h4>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Resource Type</span>
                    <span className="font-bold text-slate-900 block mt-0.5 font-mono">
                      {selectedLog.resourceType || "GLOBAL_ACTION"}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-500 block text-[11px]">Resource ID</span>
                    <span className="font-mono text-slate-900 block mt-0.5 truncate font-bold">
                      {selectedLog.resourceId || "None"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Sanitized Metadata Structured View */}
              {selectedLog.metadata && (
                <div className="p-4 rounded-2xl bg-white/50 backdrop-blur-md border border-white/80 space-y-3 shadow-xs">
                  <div className="flex items-center justify-between">
                    <h4 className="font-manrope font-bold text-xs uppercase tracking-wider text-slate-700">
                      Sanitized Event Metadata
                    </h4>
                    <span className="text-[10px] font-bold text-emerald-800 bg-emerald-500/15 px-2 py-0.5 rounded border border-emerald-500/25">
                      Secrets Redacted
                    </span>
                  </div>

                  <div className="bg-white/70 rounded-xl p-3 border border-white/90 space-y-2">
                    {typeof selectedLog.metadata === "object" && !Array.isArray(selectedLog.metadata) ? (
                      <div className="space-y-1.5">
                        {Object.entries(selectedLog.metadata).map(([k, v]) => (
                          <div key={k} className="flex items-start justify-between gap-2 py-1 border-b border-slate-200/40 last:border-0 text-xs">
                            <span className="font-bold text-slate-600">{k}:</span>
                            <span className="font-mono text-slate-900 text-right break-all font-semibold">
                              {typeof v === "object" ? JSON.stringify(v) : String(v)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <pre className="text-[11px] font-mono text-slate-900 overflow-x-auto whitespace-pre-wrap font-semibold">
                        {JSON.stringify(selectedLog.metadata, null, 2)}
                      </pre>
                    )}
                  </div>
                </div>
              )}

              {/* Compliance Invariant Notice */}
              <div className="p-4 rounded-2xl bg-teal-500/10 border border-teal-500/20 flex items-start gap-3 shadow-xs">
                <span className="material-symbols-outlined text-teal-700 text-[20px] mt-0.5 shrink-0">
                  shield_locked
                </span>
                <p className="text-xs text-slate-700 leading-relaxed font-medium">
                  <strong className="text-slate-900 font-bold">Compliance Guarantee:</strong> This audit event was recorded by the central compliance engine. Vitalis Health enforces append-only storage; records cannot be updated or deleted via application APIs.
                </p>
              </div>
            </div>

            {/* Drawer Footer */}
            <div className="p-4 border-t border-slate-200/60 bg-white/40 flex justify-end">
              <button
                onClick={() => setSelectedLog(null)}
                className="px-4 py-2 vitalis-btn-secondary rounded-xl text-xs sm:text-sm font-bold text-slate-800 transition-colors shadow-xs"
              >
                Close Drawer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
