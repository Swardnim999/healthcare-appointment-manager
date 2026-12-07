import { useEffect } from "react";
import {
  CLINIC_TIMEZONE_LABEL,
  formatClinicDateTime,
  formatClinicTime,
  formatDoctorName,
} from "../utils/formatters";

export default function RescheduleModal({
  appointment,
  rescheduleDate,
  onDateChange,
  availableSlots = [],
  selectedSlot,
  onSelectSlot,
  loadingSlots,
  rescheduleError,
  rescheduleSuccess,
  rescheduling,
  onConfirm,
  onClose,
}) {
  if (!appointment) return null;

  const doctorName = formatDoctorName(appointment.doctor?.user?.name);
  const currentFormattedTime = formatClinicDateTime(appointment.slotStart, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  // Handle Escape key to close modal
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === "Escape" && !rescheduling) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [rescheduling, onClose]);

  return (
    <div
      className="fixed inset-0 bg-slate-900/40 backdrop-blur-md flex items-center justify-center p-4 z-50 animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reschedule-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !rescheduling) {
          onClose();
        }
      }}
    >
      <div className="vitalis-glass-modal rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 sm:p-7 shadow-2xl space-y-5">
        {/* Modal Header */}
        <div className="flex justify-between items-start">
          <div>
            <h2 id="reschedule-modal-title" className="font-manrope font-bold text-xl text-slate-900">
              Reschedule Appointment
            </h2>
            <p className="font-sans text-xs sm:text-sm text-slate-600 mt-0.5 font-medium">
              With {doctorName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 hover:text-slate-800 p-1.5 rounded-xl hover:bg-white/80 transition-all"
            aria-label="Close modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Current Time Badge */}
        <div className="bg-white/60 backdrop-blur-md p-3.5 rounded-xl border border-white/90 text-xs text-slate-700 flex items-center gap-2 shadow-xs font-medium">
          <span className="material-symbols-outlined text-sky-600 text-[18px]">schedule</span>
          <span>
            Current: <strong className="text-slate-900">{currentFormattedTime} ({CLINIC_TIMEZONE_LABEL})</strong>
          </span>
        </div>

        {/* Feedback Banners */}
        {rescheduleError && (
          <div className="p-3.5 bg-red-500/15 text-red-800 rounded-xl text-xs sm:text-sm border border-red-500/25 flex items-start gap-2 font-medium">
            <span className="material-symbols-outlined text-[18px] flex-shrink-0 text-red-600">error</span>
            <span>{rescheduleError}</span>
          </div>
        )}

        {rescheduleSuccess && (
          <div className="p-3.5 bg-emerald-500/15 text-emerald-800 rounded-xl text-xs sm:text-sm border border-emerald-500/25 flex items-start gap-2 font-semibold">
            <span className="material-symbols-outlined text-[18px] text-emerald-600 flex-shrink-0">check_circle</span>
            <span>{rescheduleSuccess}</span>
          </div>
        )}

        {/* Date Selector */}
        <div>
          <label className="block font-manrope font-bold text-xs text-slate-800 uppercase tracking-wider mb-1.5">
            Select New Date
          </label>
          <input
            type="date"
            className="w-full vitalis-glass-input rounded-xl px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/40 transition-all font-medium"
            value={rescheduleDate}
            onChange={(e) => onDateChange(e.target.value)}
          />
        </div>

        {/* Available Slots */}
        <div>
          <label className="block font-manrope font-bold text-xs text-slate-800 uppercase tracking-wider mb-1.5">
            Select Available Slot ({CLINIC_TIMEZONE_LABEL})
          </label>

          {loadingSlots && (
            <div className="py-6 text-center text-xs text-slate-600 flex items-center justify-center gap-2 font-medium">
              <span className="material-symbols-outlined text-[18px] animate-spin text-teal-600">progress_activity</span>
              <span>Loading open schedule slots...</span>
            </div>
          )}

          {!loadingSlots && availableSlots.length === 0 && !rescheduleError && (
            <div className="py-4 px-3 bg-white/50 backdrop-blur-md rounded-xl text-center text-xs text-slate-600 font-medium border border-white/80">
              No open slots available on this date. Please pick another date.
            </div>
          )}

          {!loadingSlots && availableSlots.length > 0 && (
            <div className="grid grid-cols-3 gap-2 max-h-48 overflow-y-auto p-1">
              {availableSlots.map((slot) => {
                const isSelected = selectedSlot === slot;
                const formattedTime = formatClinicTime(slot, { hour: "2-digit", minute: "2-digit" });

                return (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => onSelectSlot(slot)}
                    className={`px-2.5 py-2 rounded-xl text-xs font-bold border transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40 shadow-xs ${
                      isSelected
                        ? "bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 text-white border-transparent shadow-md"
                        : "bg-white/70 hover:bg-white text-slate-800 border-white/90 hover:border-teal-500/40"
                    }`}
                  >
                    {formattedTime}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Modal Actions */}
        <div className="flex justify-end items-center gap-3 pt-3 border-t border-slate-200/60">
          <button
            type="button"
            disabled={rescheduling}
            onClick={onClose}
            className="px-4 py-2.5 text-sm text-slate-700 hover:bg-white/80 rounded-xl transition-all font-semibold focus:outline-none"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={rescheduling || !selectedSlot}
            onClick={onConfirm}
            className="px-5 py-2.5 text-sm vitalis-btn-primary disabled:opacity-50 font-semibold rounded-xl shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40 inline-flex items-center gap-2"
          >
            {rescheduling && (
              <span className="material-symbols-outlined text-[16px] animate-spin">progress_activity</span>
            )}
            <span>{rescheduling ? "Rescheduling..." : "Confirm Reschedule"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
