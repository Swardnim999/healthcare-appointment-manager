import { useEffect } from "react";
import {
  CLINIC_TIMEZONE_LABEL,
  formatClinicDate,
  formatClinicTime,
  formatDoctorName,
} from "../utils/formatters";

export default function CancelAppointmentModal({
  appointment,
  cancelling,
  cancelError,
  onConfirmCancel,
  onClose,
}) {
  if (!appointment) return null;

  const doctorName = formatDoctorName(appointment.doctor?.user?.name);
  const specialization = appointment.doctor?.specialization || "Clinical Consultation";
  const formattedDateTime = `${formatClinicDate(appointment.slotStart, {
    weekday: "short",
    month: "short",
    day: "numeric",
  })}, ${formatClinicTime(appointment.slotStart)} (${CLINIC_TIMEZONE_LABEL})`;

  // Handle Escape key to close modal
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === "Escape" && !cancelling) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [cancelling, onClose]);

  return (
    <div
      className="fixed inset-0 bg-slate-900/40 backdrop-blur-md flex items-center justify-center p-4 z-50 animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !cancelling) {
          onClose();
        }
      }}
    >
      <div className="vitalis-glass-modal rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 sm:p-7 shadow-2xl space-y-5">
        {/* Modal Header */}
        <div className="flex justify-between items-start">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-red-500/15 text-red-700 flex items-center justify-center flex-shrink-0 border border-red-500/20 shadow-xs">
              <span className="material-symbols-outlined text-[22px]">event_busy</span>
            </div>
            <div>
              <h2 id="cancel-modal-title" className="font-manrope font-bold text-xl text-slate-900">
                Cancel appointment?
              </h2>
              <p className="font-sans text-xs text-slate-600 mt-0.5 font-medium">
                Please confirm if you wish to release this visit.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={cancelling}
            onClick={onClose}
            className="text-slate-500 hover:text-slate-800 p-1.5 rounded-xl hover:bg-white/80 transition-all disabled:opacity-50"
            aria-label="Close modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Appointment Details Box */}
        <div className="bg-white/60 backdrop-blur-md p-4 rounded-2xl border border-white/90 space-y-1.5 shadow-xs">
          <p className="font-manrope font-bold text-sm text-slate-900">{doctorName}</p>
          <p className="font-sans text-xs text-slate-600 font-medium">{specialization}</p>
          <div className="flex items-center gap-1.5 text-xs text-sky-700 font-semibold pt-1">
            <span className="material-symbols-outlined text-[16px]">schedule</span>
            <span>{formattedDateTime}</span>
          </div>
        </div>

        {/* Warning text */}
        <div className="p-3.5 bg-amber-500/15 rounded-2xl border border-amber-500/25 text-amber-900 text-xs sm:text-sm flex items-start gap-2.5 shadow-xs font-medium">
          <span className="material-symbols-outlined text-[18px] text-amber-700 flex-shrink-0 mt-0.5">warning</span>
          <p className="leading-relaxed">
            This appointment will be cancelled and the reserved slot will become available again.
          </p>
        </div>

        {/* Inline Error Message on failure */}
        {cancelError && (
          <div className="p-3.5 bg-red-500/15 text-red-800 rounded-2xl text-xs sm:text-sm border border-red-500/25 flex items-start gap-2 font-medium">
            <span className="material-symbols-outlined text-[18px] flex-shrink-0 text-red-600">error</span>
            <span>{cancelError}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-col-reverse sm:flex-row justify-end items-center gap-3 pt-2 border-t border-slate-200/60">
          <button
            type="button"
            disabled={cancelling}
            onClick={onClose}
            className="w-full sm:w-auto px-5 py-2.5 text-sm text-slate-700 hover:bg-white/80 rounded-xl transition-all font-semibold focus:outline-none disabled:opacity-50"
          >
            Keep Appointment
          </button>
          <button
            type="button"
            disabled={cancelling}
            onClick={onConfirmCancel}
            className="w-full sm:w-auto px-5 py-2.5 text-sm bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 disabled:opacity-50 text-white font-semibold rounded-xl shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-red-500/40 active:scale-[0.99] inline-flex items-center justify-center gap-2"
          >
            {cancelling && (
              <span className="material-symbols-outlined text-[16px] animate-spin">progress_activity</span>
            )}
            <span>{cancelling ? "Cancelling..." : "Cancel Appointment"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
