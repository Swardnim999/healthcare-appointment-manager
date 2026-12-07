import { useState } from "react";
import { api } from "../../api";
import { getClinicTodayDateStr } from "../../utils/formatters";

export default function DoctorRequestLeaveModal({ onRequestSubmitted, onClose }) {
  const todayIso = getClinicTodayDateStr();
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (!date) {
      setError("Please select a valid date for your leave request.");
      return;
    }

    if (date < todayIso) {
      setError("Cannot request leave for past dates.");
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      const data = await api("/doctors/me/leave-requests", {
        method: "POST",
        body: { date, reason: reason.trim() },
      });

      if (onRequestSubmitted) {
        onRequestSubmitted(data);
      }
      onClose();
    } catch (err) {
      setError(err.message || "Failed to submit leave request.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="request-leave-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="vitalis-glass-modal w-full max-w-lg rounded-3xl overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-200 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <header className="px-6 py-5 border-b border-slate-200/60 flex items-center justify-between bg-white/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-950 flex items-center justify-center border border-amber-500/25 shrink-0">
              <span className="material-symbols-outlined text-[22px] text-amber-700">event_busy</span>
            </div>
            <div>
              <h2 id="request-leave-title" className="font-manrope font-bold text-lg sm:text-xl text-slate-900">
                Request Leave
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-medium">
                Submit an absence date for administrative review and approval.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-white/60 transition-colors"
            aria-label="Close modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </header>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto">
          {error && (
            <div className="p-4 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs flex items-start gap-2.5 font-medium">
              <span className="material-symbols-outlined text-[18px] text-red-600 shrink-0 mt-0.5">
                error
              </span>
              <span className="font-bold">{error}</span>
            </div>
          )}

          {/* Date Picker Input */}
          <div className="space-y-1.5">
            <label htmlFor="leave-date-input" className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
              Leave Date <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <input
                id="leave-date-input"
                type="date"
                min={todayIso}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setError("");
                }}
                disabled={submitting}
                required
                className="w-full px-4 py-2.5 vitalis-glass-input rounded-xl text-xs sm:text-sm text-slate-900 font-bold focus:outline-none focus:ring-2 focus:ring-teal-500/40 transition-all disabled:opacity-50"
              />
            </div>
            <p className="text-[11px] text-slate-500 font-medium">
              Select the calendar date you will be unavailable for patient consultations.
            </p>
          </div>

          {/* Reason Input */}
          <div className="space-y-1.5">
            <label htmlFor="leave-reason-input" className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
              Reason for Absence <span className="text-slate-400 font-normal">(Optional)</span>
            </label>
            <textarea
              id="leave-reason-input"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={submitting}
              placeholder="e.g. Medical conference, Personal leave, Family event..."
              className="w-full px-4 py-2.5 vitalis-glass-input rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/40 transition-all resize-none disabled:opacity-50 font-medium"
            />
          </div>

          {/* Notice Card */}
          <div className="p-4 bg-teal-500/10 rounded-2xl border border-teal-500/20 text-xs text-slate-700 space-y-1.5">
            <div className="font-bold text-slate-900 flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[16px] text-teal-700">info</span>
              <span>Workflow Information</span>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-600 font-medium">
              Submitted requests enter <span className="font-bold text-amber-800">Awaiting Approval</span> status. Once approved by clinic administration, the date is activated as operational leave and conflicting appointment slots are automatically managed.
            </p>
          </div>

          {/* Modal Footer Actions */}
          <footer className="pt-3 border-t border-slate-200/60 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2.5 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-white/60 rounded-xl transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !date}
              className="inline-flex items-center gap-2 px-5 py-2.5 vitalis-btn-primary rounded-xl text-xs font-bold shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting ? (
                <>
                  <span className="material-symbols-outlined text-[16px] animate-spin">refresh</span>
                  <span>Submitting Request...</span>
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-[16px]">send</span>
                  <span>Submit Request</span>
                </>
              )}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
