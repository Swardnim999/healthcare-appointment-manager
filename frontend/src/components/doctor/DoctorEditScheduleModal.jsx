import { useState, useEffect } from "react";
import { api } from "../../api";

const DAYS_CONFIG = [
  { key: "mon", label: "Monday", defaultStart: "09:00", defaultEnd: "17:00" },
  { key: "tue", label: "Tuesday", defaultStart: "09:00", defaultEnd: "17:00" },
  { key: "wed", label: "Wednesday", defaultStart: "09:00", defaultEnd: "17:00" },
  { key: "thu", label: "Thursday", defaultStart: "09:00", defaultEnd: "17:00" },
  { key: "fri", label: "Friday", defaultStart: "09:00", defaultEnd: "17:00" },
  { key: "sat", label: "Saturday", defaultStart: "10:00", defaultEnd: "14:00" },
  { key: "sun", label: "Sunday", defaultStart: "10:00", defaultEnd: "14:00" },
];

const SLOT_OPTIONS = [15, 20, 30, 45, 60];

export default function DoctorEditScheduleModal({
  doctorProfile,
  onSaved,
  onClose,
}) {
  const [slotDuration, setSlotDuration] = useState(doctorProfile?.slotDurationMin || 30);
  const [scheduleState, setScheduleState] = useState({});
  const [validationError, setValidationError] = useState("");
  const [apiError, setApiError] = useState("");
  const [saving, setSaving] = useState(false);

  // Initialize schedule state from doctorProfile
  useEffect(() => {
    const rawHours = doctorProfile?.workingHours || {};
    const initial = {};
    for (const d of DAYS_CONFIG) {
      const activeRange = rawHours[d.key];
      if (activeRange && Array.isArray(activeRange) && activeRange[0] && activeRange[1]) {
        initial[d.key] = {
          enabled: true,
          start: activeRange[0],
          end: activeRange[1],
        };
      } else {
        initial[d.key] = {
          enabled: false,
          start: d.defaultStart,
          end: d.defaultEnd,
        };
      }
    }
    setScheduleState(initial);
    setSlotDuration(doctorProfile?.slotDurationMin || 30);
  }, [doctorProfile]);

  // Lock body scroll & handle Escape key
  useEffect(() => {
    document.body.style.overflow = "hidden";
    function handleKeyDown(e) {
      if (e.key === "Escape" && !saving) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = "unset";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [saving, onClose]);

  function toggleDay(key) {
    setValidationError("");
    setScheduleState((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        enabled: !prev[key]?.enabled,
      },
    }));
  }

  function updateDayTime(key, field, value) {
    setValidationError("");
    setScheduleState((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        [field]: value,
      },
    }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setValidationError("");
    setApiError("");

    // Validate active days
    const activeDays = Object.entries(scheduleState).filter(([, val]) => val.enabled);
    if (activeDays.length === 0) {
      setValidationError("You must configure at least one active working day for patient consultations.");
      return;
    }

    const payloadHours = {};
    for (const [day, val] of activeDays) {
      if (!val.start || !val.end) {
        setValidationError(`Please provide both start and end times for ${day.toUpperCase()}.`);
        return;
      }
      const [startH, startM] = val.start.split(":").map(Number);
      const [endH, endM] = val.end.split(":").map(Number);
      const startMin = startH * 60 + startM;
      const endMin = endH * 60 + endM;
      if (startMin >= endMin) {
        setValidationError(`Start time must be before end time for ${day.toUpperCase()} (${val.start} - ${val.end}).`);
        return;
      }
      payloadHours[day] = [val.start, val.end];
    }

    setSaving(true);
    try {
      const data = await api("/doctors/me/schedule", {
        method: "PATCH",
        body: {
          workingHours: payloadHours,
          slotDurationMin: Number(slotDuration),
        },
      });
      if (onSaved) onSaved(data);
      onClose();
    } catch (err) {
      setApiError(err.message || "Failed to update practice schedule");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        className="vitalis-glass-modal rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-schedule-title"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/60 flex items-center justify-between bg-white/40 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shrink-0">
              <span className="material-symbols-outlined text-[22px] text-teal-700">timer</span>
            </div>
            <div>
              <h2 id="edit-schedule-title" className="font-manrope font-bold text-base sm:text-lg text-slate-900 leading-tight">
                Edit Practice Schedule & Hours
              </h2>
              <p className="font-sans text-xs text-slate-500 mt-0.5 font-medium">
                Configure your weekly clinical consultation availability
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            disabled={saving}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white/60 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            aria-label="Close edit schedule modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {/* Section 1: Slot Duration Selector */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
            <div>
              <label className="block font-manrope font-bold text-xs sm:text-sm text-slate-900">
                Consultation Slot Duration
              </label>
              <p className="text-xs text-slate-600 mt-0.5 font-medium">
                Specifies the default length of each bookable patient consultation slot.
              </p>
            </div>

            <div className="grid grid-cols-5 gap-2 pt-1">
              {SLOT_OPTIONS.map((min) => {
                const isSelected = Number(slotDuration) === min;
                return (
                  <button
                    key={min}
                    type="button"
                    onClick={() => setSlotDuration(min)}
                    className={`py-2.5 px-2 rounded-xl text-xs font-bold border transition-all text-center ${
                      isSelected
                        ? "vitalis-btn-primary shadow-xs ring-2 ring-teal-500/30"
                        : "vitalis-btn-secondary text-slate-700 hover:bg-white/90"
                    }`}
                  >
                    {min} min
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 2: Weekly Consultation Days & Hours */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
            <div>
              <h3 className="font-manrope font-bold text-xs sm:text-sm text-slate-900">
                Weekly Consultation Days & Working Hours
              </h3>
              <p className="text-xs text-slate-600 mt-0.5 font-medium">
                Toggle days on or off and set your clinical hours (24h format).
              </p>
            </div>

            <div className="space-y-2.5">
              {DAYS_CONFIG.map((d) => {
                const dayState = scheduleState[d.key] || { enabled: false, start: d.defaultStart, end: d.defaultEnd };
                const isEnabled = dayState.enabled;

                return (
                  <div
                    key={d.key}
                    className={`p-3 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isEnabled
                        ? "bg-white/60 border-white/80 shadow-xs"
                        : "bg-white/30 border-white/50 opacity-75"
                    }`}
                  >
                    {/* Day Toggle Switch & Label */}
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => toggleDay(d.key)}
                        className={`w-10 h-6 flex items-center rounded-full p-0.5 transition-colors ${
                          isEnabled ? "bg-teal-600" : "bg-slate-300"
                        }`}
                        aria-pressed={isEnabled}
                        aria-label={`Toggle ${d.label}`}
                      >
                        <div
                          className={`bg-white w-5 h-5 rounded-full shadow-md transform transition-transform ${
                            isEnabled ? "translate-x-4" : "translate-x-0"
                          }`}
                        ></div>
                      </button>

                      <div>
                        <span className="font-manrope font-bold text-xs sm:text-sm text-slate-900 block">
                          {d.label}
                        </span>
                        <span className="text-[11px] text-slate-500 font-medium">
                          {isEnabled ? "Active consultation day" : "Non-working day / Closed"}
                        </span>
                      </div>
                    </div>

                    {/* Time Range Inputs */}
                    {isEnabled ? (
                      <div className="flex items-center gap-2 text-xs">
                        <div className="flex items-center gap-1.5 vitalis-glass-input rounded-xl px-2.5 py-1.5">
                          <span className="material-symbols-outlined text-[15px] text-teal-700">schedule</span>
                          <input
                            type="time"
                            value={dayState.start}
                            onChange={(e) => updateDayTime(d.key, "start", e.target.value)}
                            className="bg-transparent text-slate-900 text-xs font-mono outline-none font-bold"
                            aria-label={`${d.label} Start Time`}
                          />
                        </div>

                        <span className="text-slate-400 font-bold">to</span>

                        <div className="flex items-center gap-1.5 vitalis-glass-input rounded-xl px-2.5 py-1.5">
                          <span className="material-symbols-outlined text-[15px] text-teal-700">schedule</span>
                          <input
                            type="time"
                            value={dayState.end}
                            onChange={(e) => updateDayTime(d.key, "end", e.target.value)}
                            className="bg-transparent text-slate-900 text-xs font-mono outline-none font-bold"
                            aria-label={`${d.label} End Time`}
                          />
                        </div>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-500 italic px-2.5 py-1 bg-white/40 rounded-lg self-start sm:self-auto font-medium">
                        No appointments generated
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Validation Error Alert Banner */}
          {(validationError || apiError) && (
            <div className="p-4 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs flex items-center gap-2.5 shadow-xs animate-in fade-in font-medium">
              <span className="material-symbols-outlined text-[20px] text-red-600 shrink-0">error</span>
              <span className="font-bold">{validationError || apiError}</span>
            </div>
          )}

          {/* Section 3: Invariant & Safety Notice */}
          <div className="bg-teal-500/10 rounded-2xl border border-teal-500/20 p-4 flex items-start gap-3 text-xs leading-relaxed">
            <div className="w-8 h-8 rounded-xl bg-teal-500/15 text-teal-900 flex items-center justify-center shrink-0 mt-0.5">
              <span className="material-symbols-outlined text-[18px] text-teal-700">verified_user</span>
            </div>
            <div>
              <h4 className="font-manrope font-bold text-slate-900">
                Appointment Invariant & Calendar Protection
              </h4>
              <p className="text-slate-600 mt-0.5 font-medium">
                Changes will adjust future available booking slots. Any previously confirmed patient appointments remain locked and confirmed, and will not be modified or cancelled.
              </p>
            </div>
          </div>
        </form>

        {/* Footer Actions */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-200/60 bg-white/40 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 hover:bg-white/60 rounded-xl transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/30"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 vitalis-btn-primary disabled:opacity-50 rounded-xl font-sans text-xs sm:text-sm font-bold shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40"
          >
            {saving ? (
              <>
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                <span>Saving Schedule...</span>
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-[18px]">save</span>
                <span>Save Practice Schedule</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
