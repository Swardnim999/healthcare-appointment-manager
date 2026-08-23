import { useState, useEffect } from "react";
import { api } from "../../api";
import { formatDoctorName } from "../../utils/formatters";

export default function AdminRescheduleModal({
  appointment,
  onRescheduled,
  onClose,
}) {
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [availableSlots, setAvailableSlots] = useState([]);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const todayIso = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    document.body.style.overflow = "hidden";
    function handleKeyDown(e) {
      if (e.key === "Escape" && !submitting) onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = "unset";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [submitting, onClose]);

  async function handleDateChange(newDate) {
    setRescheduleDate(newDate);
    setSelectedSlot("");
    setError("");

    if (!newDate || !appointment?.doctorId) {
      setAvailableSlots([]);
      return;
    }

    setLoadingSlots(true);
    try {
      const data = await api(`/doctors/${appointment.doctorId}/slots?date=${newDate}`);
      setAvailableSlots(data.slots || []);
    } catch (err) {
      setError(err.message || "Failed to load doctor available slots for this date");
      setAvailableSlots([]);
    } finally {
      setLoadingSlots(false);
    }
  }

  async function handleConfirm() {
    if (!selectedSlot) {
      setError("Please select a consultation slot");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      await api(`/appointments/${appointment.id}/reschedule`, {
        method: "POST",
        body: {
          newSlotStart: selectedSlot,
          newDoctorId: appointment.doctorId,
        },
      });

      if (onRescheduled) {
        onRescheduled();
      }
      onClose();
    } catch (err) {
      setError(err.message || "Failed to reschedule appointment");
    } finally {
      setSubmitting(false);
    }
  }

  if (!appointment) return null;

  const currentSlotTime = new Date(appointment.slotStart).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  const currentSlotDate = new Date(appointment.slotStart).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  const doctorName = formatDoctorName(appointment.doctor?.user?.name || "Doctor");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="vitalis-glass-modal rounded-3xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-reschedule-title"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/60 flex items-center justify-between bg-white/40 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[22px] text-teal-700">edit_calendar</span>
            </div>
            <div>
              <h2 id="admin-reschedule-title" className="font-manrope font-bold text-base sm:text-lg text-slate-900 leading-tight">
                Reschedule Patient Visit
              </h2>
              <p className="font-sans text-xs text-slate-500 mt-0.5 font-medium">
                Session with <span className="font-bold text-slate-900">{appointment.patient?.name}</span>
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white/60 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            aria-label="Close reschedule modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Content Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1 font-medium">
          {/* Current Booking Context */}
          <div className="vitalis-glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 block">
                Current Scheduled Slot
              </span>
              <p className="font-manrope font-bold text-sm text-slate-900 mt-0.5">
                {currentSlotDate} at {currentSlotTime}
              </p>
              <p className="text-xs text-slate-500 font-medium">
                Practitioner: {doctorName} ({appointment.doctor?.specialization})
              </p>
            </div>

            <span className="px-3 py-1 bg-white/60 text-slate-700 rounded-xl text-xs font-bold self-start sm:self-auto border border-white/80 shadow-xs">
              {appointment.patient?.email}
            </span>
          </div>

          {/* Date Picker */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-800">
              Select New Consultation Date <span className="text-red-600">*</span>
            </label>
            <input
              type="date"
              min={todayIso}
              value={rescheduleDate}
              onChange={(e) => handleDateChange(e.target.value)}
              className="w-full vitalis-glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 outline-none transition-all font-semibold"
            />
          </div>

          {/* Slots Selector */}
          {rescheduleDate && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  Available Slots ({availableSlots.length})
                </span>
                {loadingSlots && (
                  <span className="text-xs text-teal-700 font-bold flex items-center gap-1">
                    <span className="w-3.5 h-3.5 border-2 border-teal-600/30 border-t-teal-700 rounded-full animate-spin"></span>
                    Loading slots...
                  </span>
                )}
              </div>

              {availableSlots.length > 0 ? (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 max-h-48 overflow-y-auto p-1">
                  {availableSlots.map((slot) => {
                    const slotDate = new Date(slot);
                    const timeLabel = slotDate.toLocaleTimeString("en-US", {
                      hour: "numeric",
                      minute: "2-digit",
                      hour12: true,
                    });
                    const isSelected = selectedSlot === slot;

                    return (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setSelectedSlot(slot)}
                        className={`py-2.5 px-3 rounded-xl font-mono text-xs font-bold border transition-all text-center shadow-xs ${
                          isSelected
                            ? "vitalis-btn-primary text-white ring-2 ring-teal-500/20"
                            : "bg-white/60 text-slate-800 hover:bg-white border-white/90"
                        }`}
                      >
                        {timeLabel}
                      </button>
                    );
                  })}
                </div>
              ) : (
                !loadingSlots && (
                  <div className="p-6 bg-white/40 rounded-2xl text-center space-y-1 border border-white/60">
                    <p className="text-xs font-bold text-slate-800">No available slots on this date</p>
                    <p className="text-[11px] text-slate-500 font-medium">
                      The doctor may be closed, fully booked, or on scheduled leave on this date.
                    </p>
                  </div>
                )
              )}
            </div>
          )}

          {/* Error Banner */}
          {error && (
            <div className="p-3.5 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs flex items-center gap-2 shadow-xs font-bold">
              <span className="material-symbols-outlined text-[18px] text-red-600">error</span>
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-200/60 bg-white/40 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 hover:bg-white/60 rounded-xl transition-colors"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting || !selectedSlot}
            className="inline-flex items-center gap-2 px-6 py-2.5 vitalis-btn-primary disabled:opacity-50 text-white rounded-xl font-sans text-xs sm:text-sm font-bold shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40"
          >
            {submitting ? (
              <>
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                <span>Rescheduling...</span>
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-[18px]">check</span>
                <span>Confirm Reschedule</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
