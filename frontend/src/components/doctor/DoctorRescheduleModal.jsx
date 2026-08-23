import { useEffect } from "react";

export default function DoctorRescheduleModal({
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
  useEffect(() => {
    document.body.style.overflow = "hidden";
    function handleKeyDown(e) {
      if (e.key === "Escape" && !rescheduling) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = "unset";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [rescheduling, onClose]);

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

  const patientInitials = appointment.patient?.name
    ? appointment.patient.name
        .split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "PT";

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && !rescheduling) onClose();
      }}
    >
      <div
        className="vitalis-glass-modal rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reschedule-modal-title"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/60 flex items-center justify-between bg-white/40 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shrink-0">
              <span className="material-symbols-outlined text-[22px] text-teal-700">edit_calendar</span>
            </div>
            <div>
              <h2 id="reschedule-modal-title" className="font-manrope font-bold text-base sm:text-lg text-slate-900 leading-tight">
                Reschedule Patient Visit
              </h2>
              <p className="font-sans text-xs text-slate-500 mt-0.5 font-medium">
                Adjust consultation time for <span className="font-bold text-slate-900">{appointment.patient?.name}</span>
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            disabled={rescheduling}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white/60 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            aria-label="Close reschedule modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 sm:space-y-5 flex-1">
          {/* Section 1: Patient & Current Schedule Context Card */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-extrabold text-xs shrink-0">
                {patientInitials}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                    {appointment.patient?.name}
                  </span>
                  <span className="text-[10px] font-bold text-teal-900 px-2 py-0.5 bg-teal-500/15 rounded border border-teal-500/25 uppercase">
                    Patient
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-sans font-medium">
                  {appointment.patient?.email}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs bg-white/50 px-3 py-1.5 rounded-xl border border-white/80">
              <span className="text-slate-500 font-medium">Currently:</span>
              <span className="font-bold text-teal-800">{currentSlotDate} at {currentSlotTime}</span>
            </div>
          </div>

          {/* Section 2: Date & Available Slots Selection Card */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
            <div>
              <label htmlFor="reschedule-date-input" className="block font-manrope font-bold text-xs sm:text-sm text-slate-900 mb-1.5">
                Select New Consultation Date
              </label>
              <input
                id="reschedule-date-input"
                type="date"
                min={todayIso}
                value={rescheduleDate}
                onChange={(e) => onDateChange(e.target.value)}
                className="w-full vitalis-glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 outline-none font-bold transition-all"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="font-manrope font-bold text-xs sm:text-sm text-slate-900 block">
                  Available Clinic Slots
                </label>
                {availableSlots.length > 0 && (
                  <span className="text-[11px] font-bold text-teal-800 bg-teal-500/15 px-2.5 py-0.5 rounded-full border border-teal-500/25">
                    {availableSlots.length} slot{availableSlots.length > 1 ? "s" : ""} available
                  </span>
                )}
              </div>

              {loadingSlots ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <div key={n} className="h-10 bg-white/40 rounded-xl animate-pulse"></div>
                  ))}
                </div>
              ) : availableSlots.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 max-h-52 overflow-y-auto p-1">
                  {availableSlots.map((slotIso) => {
                    const isSelected = selectedSlot === slotIso;
                    const timeLabel = new Date(slotIso).toLocaleTimeString("en-US", {
                      hour: "numeric",
                      minute: "2-digit",
                      hour12: true,
                    });
                    return (
                      <button
                        key={slotIso}
                        type="button"
                        onClick={() => onSelectSlot(slotIso)}
                        className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all flex items-center justify-center gap-1.5 ${
                          isSelected
                            ? "vitalis-btn-primary shadow-xs ring-2 ring-teal-500/30"
                            : "vitalis-btn-secondary text-slate-700 hover:bg-white/90"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          {isSelected ? "check" : "schedule"}
                        </span>
                        <span>{timeLabel}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="p-4 bg-white/40 rounded-xl text-center text-xs text-slate-500 border border-white/60 font-medium">
                  {rescheduleError || "No available slots on this date. Please pick another date."}
                </div>
              )}
            </div>
          </div>

          {/* Messages */}
          {rescheduleSuccess && (
            <div className="p-4 bg-emerald-500/15 text-emerald-900 rounded-2xl border border-emerald-500/25 text-xs flex items-center gap-2.5 shadow-xs font-medium">
              <span className="material-symbols-outlined text-[20px] text-emerald-700">check_circle</span>
              <span className="font-bold">{rescheduleSuccess}</span>
            </div>
          )}

          {rescheduleError && !availableSlots.length && (
            <div className="p-4 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs flex items-center gap-2 shadow-xs font-medium">
              <span className="material-symbols-outlined text-[18px] text-red-600">error</span>
              <span className="font-bold">{rescheduleError}</span>
            </div>
          )}

          {/* Section 3: Notification Info Panel */}
          <div className="bg-teal-500/10 rounded-2xl border border-teal-500/20 p-4 flex items-start gap-3 text-xs">
            <div className="w-8 h-8 rounded-xl bg-teal-500/15 text-teal-900 flex items-center justify-center shrink-0 mt-0.5">
              <span className="material-symbols-outlined text-[18px] text-teal-700">mark_email_read</span>
            </div>
            <div className="leading-relaxed">
              <h4 className="font-manrope font-bold text-slate-900">
                Automated Notification & Calendar Synchronization
              </h4>
              <p className="text-slate-600 mt-0.5 font-medium">
                Rescheduling will atomically update the appointment slot, notify the patient via email, and update both Google Calendar event entries.
              </p>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-200/60 bg-white/40 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={rescheduling}
            className="px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 hover:bg-white/60 rounded-xl transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/30"
          >
            Keep Current Slot
          </button>

          <button
            type="button"
            onClick={onConfirm}
            disabled={!selectedSlot || rescheduling || loadingSlots}
            className="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 vitalis-btn-primary disabled:opacity-50 rounded-xl font-sans text-xs sm:text-sm font-bold shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40"
          >
            {rescheduling ? (
              <>
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                <span>Rescheduling...</span>
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-[18px]">event_repeat</span>
                <span>Confirm Reschedule</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
