import { useState, useEffect } from "react";
import { api } from "../../api";
import { formatDoctorName } from "../../utils/formatters";

export default function AdminCancelModal({
  appointment,
  onCancelled,
  onClose,
}) {
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    document.body.style.overflow = "hidden";
    function handleKeyDown(e) {
      if (e.key === "Escape" && !cancelling) onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = "unset";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [cancelling, onClose]);

  if (!appointment) return null;

  const { patient, doctor, slotStart } = appointment;
  const startDate = new Date(slotStart);
  const formattedDate = startDate.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const formattedTime = startDate.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

  const patientInitials = patient?.name
    ? patient.name
        .split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "PT";

  const doctorName = formatDoctorName(doctor?.user?.name || "Doctor");

  async function handleConfirmCancel() {
    setCancelling(true);
    setError("");
    try {
      await api(`/appointments/${appointment.id}/cancel`, {
        method: "POST",
      });

      if (onCancelled) {
        onCancelled();
      }
      onClose();
    } catch (err) {
      setError(err.message || "Failed to cancel appointment");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && !cancelling) onClose();
      }}
    >
      <div
        className="vitalis-glass-modal rounded-3xl max-w-lg w-full overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-cancel-title"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/60 flex items-center justify-between bg-white/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-red-500/15 text-red-900 flex items-center justify-center border border-red-500/25 shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[22px] text-red-600">event_busy</span>
            </div>
            <div>
              <h2 id="admin-cancel-title" className="font-manrope font-bold text-base sm:text-lg text-slate-900 leading-tight">
                Cancel Clinic Appointment
              </h2>
              <p className="font-sans text-xs text-slate-500 mt-0.5 font-medium">
                Session with <span className="font-bold text-slate-900">{patient?.name}</span>
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            disabled={cancelling}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white/60 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-red-500/40"
            aria-label="Close cancel modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-4 font-medium">
          {/* Patient Context Card */}
          <div className="vitalis-glass-card rounded-2xl p-4 flex items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-bold text-xs shrink-0 shadow-xs">
                {patientInitials}
              </div>
              <div>
                <span className="font-manrope font-bold text-sm text-slate-900 block">
                  {patient?.name}
                </span>
                <span className="text-xs text-slate-500 font-sans">
                  {patient?.email}
                </span>
              </div>
            </div>

            <div className="text-right text-xs">
              <p className="font-bold text-slate-900">{formattedDate}</p>
              <p className="text-teal-800 font-bold mt-0.5">{formattedTime}</p>
            </div>
          </div>

          {/* Practitioner Note */}
          <div className="p-3 bg-white/60 backdrop-blur-md rounded-xl border border-white/80 text-xs text-slate-600 shadow-xs">
            Practitioner: <strong className="text-slate-900 font-bold">{doctorName}</strong> ({doctor?.specialization})
          </div>

          {/* Cancellation Notice Warning Card */}
          <div className="p-4 bg-red-500/15 rounded-2xl border border-red-500/25 flex items-start gap-3 text-xs leading-relaxed shadow-xs">
            <span className="material-symbols-outlined text-[20px] text-red-600 shrink-0 mt-0.5">
              warning
            </span>
            <div>
              <h4 className="font-manrope font-bold text-red-950">
                Slot Release & Notification Protocol
              </h4>
              <p className="text-red-950/80 mt-1">
                Cancelling will permanently release this appointment slot. Automated email notifications will be sent to both patient (<strong className="text-red-950 font-bold">{patient?.email}</strong>) and doctor, and all associated Google Calendar events will be removed.
              </p>
            </div>
          </div>

          {/* Error Banner */}
          {error && (
            <div className="p-3.5 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs flex items-center gap-2 shadow-xs font-bold">
              <span className="material-symbols-outlined text-[18px] text-red-600">error</span>
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-200/60 bg-white/40 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={cancelling}
            className="px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 hover:bg-white/60 rounded-xl transition-colors"
          >
            Keep Appointment
          </button>

          <button
            type="button"
            onClick={handleConfirmCancel}
            disabled={cancelling}
            className="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 disabled:opacity-50 text-white rounded-xl font-sans text-xs sm:text-sm font-bold shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-red-500/40"
          >
            {cancelling ? (
              <>
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                <span>Cancelling...</span>
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-[18px]">cancel</span>
                <span>Confirm Cancellation</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
