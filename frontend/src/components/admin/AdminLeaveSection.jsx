import { useState, useEffect } from "react";
import { api } from "../../api";
import {
  formatClinicDate,
  formatDoctorName,
  getClinicTodayDateStr,
  getDoctorInitials,
} from "../../utils/formatters";

export default function AdminLeaveSection({
  doctors = [],
  preselectedDoctorId = "",
  onLeaveMarked,
  onLeaveRemoved,
}) {
  const [selectedDoctorId, setSelectedDoctorId] = useState(preselectedDoctorId || "");
  const [leaveDate, setLeaveDate] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmingLeave, setConfirmingLeave] = useState(null);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [doctorFilter, setDoctorFilter] = useState("ALL");

  // Leave Requests state
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [confirmingAction, setConfirmingAction] = useState(null); // { type: 'APPROVE' | 'REJECT', request }
  const [actionProcessing, setActionProcessing] = useState(false);

  const todayIso = getClinicTodayDateStr();

  function loadLeaveRequests() {
    setLoadingRequests(true);
    api("/admin/leave-requests")
      .then((data) => {
        setLeaveRequests(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        console.error("Failed to load leave requests:", err);
      })
      .finally(() => setLoadingRequests(false));
  }

  useEffect(() => {
    loadLeaveRequests();
  }, []);

  useEffect(() => {
    if (preselectedDoctorId) {
      setSelectedDoctorId(preselectedDoctorId);
    } else if (doctors.length > 0 && !selectedDoctorId) {
      setSelectedDoctorId(doctors[0].id);
    }
  }, [preselectedDoctorId, doctors]);

  // Aggregate all leaves across all doctors for the roster
  const allLeaves = [];
  doctors.forEach((d) => {
    if (Array.isArray(d.leaves)) {
      d.leaves.forEach((l) => {
        allLeaves.push({
          ...l,
          doctorId: d.id,
          doctorName: formatDoctorName(d.user?.name),
          specialization: d.specialization,
        });
      });
    }
  });

  // Sort leaves by date ascending
  allLeaves.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const filteredLeaves = allLeaves.filter((l) => {
    if (doctorFilter === "ALL") return true;
    return l.doctorId === doctorFilter;
  });

  async function handleMarkLeave(e) {
    e.preventDefault();
    if (!selectedDoctorId || !leaveDate) {
      setError("Please select a practitioner and date for leave");
      return;
    }

    setSubmitting(true);
    setError("");
    setSuccessMsg("");
    try {
      const data = await api(`/admin/doctors/${selectedDoctorId}/leave`, {
        method: "POST",
        body: { date: leaveDate, reason },
      });

      const selectedDoc = doctors.find((d) => d.id === selectedDoctorId);
      const docName = formatDoctorName(selectedDoc?.user?.name || "Doctor");

      const emailInfo = data?.integrations?.email;
      const emailSummary = emailInfo
        ? ` Email status: ${emailInfo.accepted || 0} accepted, ${emailInfo.queuedForRetry || 0} queued for retry, ${emailInfo.failedOrUnconfigured || 0} unconfigured/failed.`
        : "";
      setSuccessMsg(
        `Leave marked for ${docName} on ${leaveDate}. ${data.affectedAppointments || 0} booked appointment(s) cancelled.${emailSummary}`
      );
      setLeaveDate("");
      setReason("");

      if (onLeaveMarked) {
        onLeaveMarked();
      }
      loadLeaveRequests();
    } catch (err) {
      setError(err.message || "Failed to mark doctor on leave");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmRemoveLeave() {
    if (!confirmingLeave) return;

    const { doctorId, id, date } = confirmingLeave;
    setDeletingId(id || date);
    setError("");
    try {
      await api(`/admin/doctors/${doctorId}/leave/${id || date}`, {
        method: "DELETE",
      });
      setSuccessMsg(`Leave on ${date} removed successfully. Doctor availability reopened.`);
      setConfirmingLeave(null);
      if (onLeaveRemoved) {
        onLeaveRemoved();
      }
      loadLeaveRequests();
    } catch (err) {
      setError(err.message || "Failed to remove leave record");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleExecuteAction() {
    if (!confirmingAction) return;
    const { type, request } = confirmingAction;

    setActionProcessing(true);
    setError("");
    setSuccessMsg("");

    try {
      if (type === "APPROVE") {
        const data = await api(`/admin/leave-requests/${request.id}/approve`, {
          method: "POST",
        });
        const docName = formatDoctorName(request.doctor?.user?.name || "Doctor");
        const emailInfo = data?.integrations?.email;
        const emailSummary = emailInfo
          ? ` Email status: ${emailInfo.accepted || 0} accepted, ${emailInfo.queuedForRetry || 0} queued for retry, ${emailInfo.failedOrUnconfigured || 0} unconfigured/failed.`
          : "";
        setSuccessMsg(
          `Leave request for ${docName} on ${request.date} approved. ${data.affectedAppointments || 0} conflicting appointment(s) cancelled.${emailSummary}`
        );
        if (onLeaveMarked) {
          onLeaveMarked();
        }
      } else {
        await api(`/admin/leave-requests/${request.id}/reject`, {
          method: "POST",
        });
        const docName = formatDoctorName(request.doctor?.user?.name || "Doctor");
        setSuccessMsg(`Leave request for ${docName} on ${request.date} declined.`);
      }

      setConfirmingAction(null);
      loadLeaveRequests();
    } catch (err) {
      setError(err.message || `Failed to ${type === "APPROVE" ? "approve" : "reject"} leave request.`);
    } finally {
      setActionProcessing(false);
    }
  }

  const pendingRequests = leaveRequests.filter((r) => r.status === "REQUESTED");
  const reviewedRequests = leaveRequests.filter((r) => r.status !== "REQUESTED");

  return (
    <div className="space-y-6">
      {/* Toast Notifications */}
      {successMsg && (
        <div className="p-4 bg-emerald-500/15 text-emerald-900 rounded-2xl border border-emerald-500/25 text-xs sm:text-sm flex items-center justify-between shadow-xs animate-in fade-in font-medium">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-[20px] text-emerald-700">check_circle</span>
            <span className="font-bold">{successMsg}</span>
          </div>
          <button
            onClick={() => setSuccessMsg("")}
            className="text-xs uppercase font-bold tracking-wider hover:underline text-emerald-800"
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="p-4 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs sm:text-sm flex items-center justify-between shadow-xs animate-in fade-in font-medium">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-[20px] text-red-600">error</span>
            <span className="font-bold">{error}</span>
          </div>
          <button
            onClick={() => setError("")}
            className="text-xs uppercase font-bold tracking-wider hover:underline text-red-700"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* SECTION 1: Doctor Leave Requests (Review & Approval) */}
      <div className="vitalis-glass-card rounded-3xl p-5 sm:p-6 space-y-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-900 flex items-center justify-center border border-amber-500/25 shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[22px] text-amber-700">pending_actions</span>
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
                  Doctor Leave Requests
                </h2>
                {pendingRequests.length > 0 && (
                  <span className="px-2.5 py-0.5 text-[11px] font-bold rounded-full bg-amber-500/15 text-amber-900 border border-amber-500/25 shadow-xs">
                    {pendingRequests.length} Pending
                  </span>
                )}
              </div>
              <p className="font-sans text-xs text-slate-500 font-medium">
                Review submitted practitioner absence requests before activating operational leave
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadLeaveRequests}
            disabled={loadingRequests}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-teal-900 vitalis-btn-secondary rounded-xl transition-all shadow-xs self-start sm:self-auto disabled:opacity-50"
          >
            <span className={`material-symbols-outlined text-[16px] text-teal-700 ${loadingRequests ? "animate-spin" : ""}`}>
              refresh
            </span>
            <span>Refresh Requests</span>
          </button>
        </div>

        {loadingRequests ? (
          <div className="py-8 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs font-medium">
            <span className="material-symbols-outlined text-2xl animate-spin text-teal-700">progress_activity</span>
            <span>Loading leave requests...</span>
          </div>
        ) : pendingRequests.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pendingRequests.map((req) => {
              const docName = formatDoctorName(req.doctor?.user?.name || "Doctor");
              return (
                <div
                  key={req.id}
                  className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 shadow-xs flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-950 flex items-center justify-center font-manrope font-extrabold text-xs shrink-0 border border-amber-500/30">
                          {getDoctorInitials(docName)}
                        </div>
                        <div>
                          <h4 className="font-manrope font-bold text-sm text-slate-900 leading-tight">
                            {docName}
                          </h4>
                          <span className="text-[11px] text-slate-600 font-medium">
                            {req.doctor?.specialization}
                          </span>
                        </div>
                      </div>

                      <span className="px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-full bg-amber-500/15 text-amber-950 border border-amber-500/25">
                        Awaiting Review
                      </span>
                    </div>

                    <div className="p-3 bg-white/60 backdrop-blur-md rounded-xl border border-white/80 space-y-1">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-900 font-mono">
                        <span className="material-symbols-outlined text-[16px] text-amber-700">event</span>
                        <span>{req.date}</span>
                      </div>
                      {req.reason ? (
                        <p className="text-xs text-slate-700 font-medium">
                          Reason: {req.reason}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-400 italic">
                          No reason provided
                        </p>
                      )}
                      <p className="text-[10px] text-slate-400 pt-0.5 font-medium">
                        Requested on {formatClinicDate(req.createdAt, { month: "short", day: "numeric", year: "numeric" })}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-amber-500/20">
                    <button
                      type="button"
                      onClick={() => setConfirmingAction({ type: "REJECT", request: req })}
                      className="px-3 py-1.5 text-xs font-bold text-slate-700 hover:text-slate-900 bg-white/70 hover:bg-white border border-white/90 rounded-xl transition-all shadow-xs"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingAction({ type: "APPROVE", request: req })}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs transition-all focus:outline-none focus:ring-2 focus:ring-emerald-600/40"
                    >
                      <span className="material-symbols-outlined text-[16px]">check</span>
                      <span>Approve Leave</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-6 bg-white/40 rounded-2xl text-center space-y-1 border border-white/60">
            <span className="material-symbols-outlined text-2xl text-emerald-700">task_alt</span>
            <p className="text-xs text-slate-900 font-bold">No Pending Leave Requests</p>
            <p className="text-[11px] text-slate-500 font-medium">
              All submitted doctor leave requests have been reviewed and processed.
            </p>
          </div>
        )}
      </div>

      {/* SECTION 2: 2-Column Grid for Direct Leave Scheduling & Active Leaves Roster */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column (5 cols): Schedule Doctor Leave Form */}
        <div className="lg:col-span-5 vitalis-glass-card rounded-3xl p-5 sm:p-6 space-y-5 shadow-sm">
          <div className="flex items-center gap-3 pb-2 border-b border-slate-200/60">
            <div className="w-10 h-10 rounded-2xl bg-red-500/15 text-red-900 flex items-center justify-center border border-red-500/25 shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[22px] text-red-600">event_busy</span>
            </div>
            <div>
              <h2 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
                Schedule Direct Leave
              </h2>
              <p className="font-sans text-xs text-slate-500 font-medium">
                Directly block availability and resolve booking conflicts
              </p>
            </div>
          </div>

          <form onSubmit={handleMarkLeave} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1.5">
                Select Practitioner <span className="text-red-600">*</span>
              </label>
              <select
                value={selectedDoctorId}
                onChange={(e) => setSelectedDoctorId(e.target.value)}
                required
                className="w-full vitalis-glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 outline-none transition-all font-semibold cursor-pointer"
              >
                <option value="" disabled>Select a doctor...</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {formatDoctorName(d.user?.name)} — {d.specialization}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1.5">
                Leave Date <span className="text-red-600">*</span>
              </label>
              <input
                type="date"
                min={todayIso}
                value={leaveDate}
                onChange={(e) => setLeaveDate(e.target.value)}
                required
                className="w-full vitalis-glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 outline-none transition-all font-semibold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1.5">
                Reason / Note <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Medical conference, Personal leave"
                className="w-full vitalis-glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium"
              />
            </div>

            {/* Conflict Automation Notice */}
            <div className="p-3.5 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 space-y-1.5 text-xs text-slate-600">
              <span className="font-bold text-slate-900 flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-teal-700">info</span>
                Automated Conflict Protocol:
              </span>
              <ul className="list-disc list-inside space-y-1 text-[11px] leading-relaxed pl-1 text-slate-700 font-medium">
                <li>Cancels existing booked appointments on this date (`CANCELLED_BY_LEAVE`)</li>
                <li>Sends cancellation notices with rebooking links to affected patients</li>
                <li>Removes associated Google Calendar events for patient and doctor</li>
                <li>Prevents new bookings and slot holds on this date</li>
              </ul>
            </div>

            <button
              type="submit"
              disabled={submitting || !selectedDoctorId || !leaveDate}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-xl font-sans text-xs sm:text-sm font-bold shadow-xs transition-all focus:outline-none focus:ring-2 focus:ring-red-500/40"
            >
              {submitting ? (
                <>
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                  <span>Marking Leave & Resolving Conflicts...</span>
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-[18px]">event_busy</span>
                  <span>Confirm & Block Leave Date</span>
                </>
              )}
            </button>
          </form>
        </div>

        {/* Right Column (7 cols): Active Leaves Roster */}
        <div className="lg:col-span-7 vitalis-glass-card rounded-3xl p-5 sm:p-6 space-y-5 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200/60">
            <div>
              <h3 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
                Active Scheduled Leaves ({allLeaves.length})
              </h3>
              <p className="font-sans text-xs text-slate-500 font-medium">
                Upcoming blocked dates across all clinic practitioners
              </p>
            </div>

            {/* Filter by Doctor */}
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-bold">Filter:</span>
              <select
                value={doctorFilter}
                onChange={(e) => setDoctorFilter(e.target.value)}
                className="vitalis-glass-input rounded-xl px-2.5 py-1 text-xs text-slate-900 outline-none font-semibold cursor-pointer"
              >
                <option value="ALL">All Practitioners</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {formatDoctorName(d.user?.name)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredLeaves.length > 0 ? (
            <div className="space-y-3">
              {filteredLeaves.map((l) => (
                <div
                  key={l.id || `${l.doctorId}-${l.date}`}
                  className="p-4 rounded-2xl bg-white/50 backdrop-blur-md border border-white/80 hover:border-red-300 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-red-500/15 text-red-900 border border-red-500/25 flex items-center justify-center font-manrope font-extrabold text-xs shrink-0 shadow-xs">
                      {getDoctorInitials(l.doctorName)}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-manrope font-bold text-sm text-slate-900">
                          {l.doctorName}
                        </span>
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 bg-teal-500/15 text-teal-900 border border-teal-500/25 rounded-md">
                          {l.specialization}
                        </span>
                      </div>
                      <p className="font-sans text-xs text-slate-500 mt-0.5 font-medium">
                        {l.reason ? `Reason: ${l.reason}` : "No specific reason provided"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 self-end sm:self-auto">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-red-500/15 text-red-900 border border-red-500/25 rounded-xl font-mono text-xs font-bold shadow-xs">
                      <span className="material-symbols-outlined text-[16px] text-red-600">event</span>
                      <span>{l.date}</span>
                    </span>

                    <button
                      type="button"
                      onClick={() => setConfirmingLeave(l)}
                      disabled={deletingId === (l.id || l.date)}
                      className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-500/15 rounded-lg transition-colors"
                      title="Remove leave date"
                    >
                      {deletingId === (l.id || l.date) ? (
                        <span className="w-4 h-4 border-2 border-red-600/30 border-t-red-600 rounded-full animate-spin block"></span>
                      ) : (
                        <span className="material-symbols-outlined text-[18px]">delete</span>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-10 bg-white/40 rounded-3xl text-center space-y-2 border border-white/60">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-900 mx-auto flex items-center justify-center border border-emerald-500/25 shadow-xs">
                <span className="material-symbols-outlined text-[24px] text-emerald-700">event_available</span>
              </div>
              <p className="font-manrope font-bold text-sm text-slate-900">
                No active leaves found
              </p>
              <p className="font-sans text-xs text-slate-500 max-w-xs mx-auto font-medium">
                {doctorFilter !== "ALL"
                  ? "This practitioner currently has no scheduled leaves."
                  : "All clinic doctors are currently available according to their weekly practice schedule."}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* In-App Confirmation Modal for Action Execution (Approve / Reject Request) */}
      {confirmingAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
          onClick={(e) => {
            if (e.target === e.currentTarget && !actionProcessing) setConfirmingAction(null);
          }}
        >
          <div
            className="vitalis-glass-modal rounded-3xl max-w-md w-full overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-action-title"
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200/60 flex items-center justify-between bg-white/40">
              <div className="flex items-center gap-3">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center border ${
                    confirmingAction.type === "APPROVE"
                      ? "bg-emerald-500/15 text-emerald-900 border-emerald-500/25"
                      : "bg-slate-200/60 text-slate-700 border-slate-300"
                  }`}
                >
                  <span className="material-symbols-outlined text-[20px]">
                    {confirmingAction.type === "APPROVE" ? "check_circle" : "cancel"}
                  </span>
                </div>
                <div>
                  <h3 id="confirm-action-title" className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                    {confirmingAction.type === "APPROVE" ? "Approve Leave Request" : "Decline Leave Request"}
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">Administrative Decision</p>
                </div>
              </div>

              <button
                onClick={() => setConfirmingAction(null)}
                disabled={actionProcessing}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white/60 rounded-full transition-colors"
                aria-label="Close modal"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4">
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed font-medium">
                {confirmingAction.type === "APPROVE" ? (
                  <>
                    Are you sure you want to approve the leave request for{" "}
                    <strong className="text-slate-900 font-bold">
                      {formatDoctorName(confirmingAction.request.doctor?.user?.name)}
                    </strong>{" "}
                    on <strong className="text-slate-900 font-bold">{confirmingAction.request.date}</strong>?
                  </>
                ) : (
                  <>
                    Are you sure you want to decline the leave request for{" "}
                    <strong className="text-slate-900 font-bold">
                      {formatDoctorName(confirmingAction.request.doctor?.user?.name)}
                    </strong>{" "}
                    on <strong className="text-slate-900 font-bold">{confirmingAction.request.date}</strong>?
                  </>
                )}
              </p>

              {confirmingAction.type === "APPROVE" && (
                <div className="p-3.5 bg-amber-500/10 rounded-2xl border border-amber-500/20 text-xs text-amber-950 space-y-1">
                  <div className="font-bold flex items-center gap-1.5 text-amber-900">
                    <span className="material-symbols-outlined text-[16px] text-amber-700">warning</span>
                    <span>Conflict Resolution Protocol:</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-700 font-medium">
                    Approving will immediately create an operational leave, block future slot generation, cancel any existing booked appointments on this date, and notify affected patients by email.
                  </p>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="px-6 py-4 border-t border-slate-200/60 flex items-center justify-end gap-2.5 bg-white/40">
              <button
                type="button"
                onClick={() => setConfirmingAction(null)}
                disabled={actionProcessing}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 bg-white/60 hover:bg-white rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteAction}
                disabled={actionProcessing}
                className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white rounded-xl shadow-xs transition-all focus:outline-none focus:ring-2 disabled:opacity-50 ${
                  confirmingAction.type === "APPROVE"
                    ? "bg-emerald-600 hover:bg-emerald-700 focus:ring-emerald-600/40"
                    : "bg-slate-700 hover:bg-slate-800 focus:ring-slate-600/40"
                }`}
              >
                {actionProcessing ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                    <span>Processing...</span>
                  </>
                ) : (
                  <>
                    <span className="material-symbols-outlined text-[16px]">
                      {confirmingAction.type === "APPROVE" ? "check" : "close"}
                    </span>
                    <span>{confirmingAction.type === "APPROVE" ? "Confirm & Approve" : "Confirm & Decline"}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App Confirmation Modal for Leave Deletion */}
      {confirmingLeave && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingId) setConfirmingLeave(null);
          }}
        >
          <div
            className="vitalis-glass-modal rounded-3xl max-w-md w-full overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-remove-leave-title"
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200/60 flex items-center justify-between bg-white/40">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-900 flex items-center justify-center border border-amber-500/25">
                  <span className="material-symbols-outlined text-[20px] text-amber-700">event_available</span>
                </div>
                <div>
                  <h3 id="confirm-remove-leave-title" className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                    Remove Scheduled Leave
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">Reopen doctor availability</p>
                </div>
              </div>

              <button
                onClick={() => setConfirmingLeave(null)}
                disabled={Boolean(deletingId)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white/60 rounded-full transition-colors"
                aria-label="Close modal"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 space-y-3">
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed font-medium">
                Are you sure you want to remove the scheduled leave for{" "}
                <strong className="text-slate-900 font-bold">{confirmingLeave.doctorName}</strong> on{" "}
                <strong className="text-slate-900 font-bold font-mono">{confirmingLeave.date}</strong>?
              </p>
              <div className="p-3.5 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 text-xs text-slate-600 font-medium">
                <span className="font-bold text-slate-900">Effect:</span> The doctor will become available
                for online patient bookings on this date according to their weekly practice schedule.
              </div>
            </div>

            {/* Modal Actions */}
            <div className="px-5 py-4 border-t border-slate-200/60 flex items-center justify-end gap-2.5 bg-white/40">
              <button
                type="button"
                onClick={() => setConfirmingLeave(null)}
                disabled={Boolean(deletingId)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 bg-white/60 hover:bg-white rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRemoveLeave}
                disabled={Boolean(deletingId)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl shadow-xs transition-all focus:outline-none focus:ring-2 focus:ring-red-500/40 disabled:opacity-50"
              >
                {deletingId ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                    <span>Removing...</span>
                  </>
                ) : (
                  <>
                    <span className="material-symbols-outlined text-[16px]">check</span>
                    <span>Confirm & Remove</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
