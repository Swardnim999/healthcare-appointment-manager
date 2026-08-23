import { useState, useEffect } from "react";
import { api } from "../../api";
import { formatDoctorName } from "../../utils/formatters";

const DAYS = [
  { key: "mon", label: "Monday", short: "Mon" },
  { key: "tue", label: "Tuesday", short: "Tue" },
  { key: "wed", label: "Wednesday", short: "Wed" },
  { key: "thu", label: "Thursday", short: "Thu" },
  { key: "fri", label: "Friday", short: "Fri" },
  { key: "sat", label: "Saturday", short: "Sat" },
  { key: "sun", label: "Sunday", short: "Sun" },
];

const SPECIALIZATION_SUGGESTIONS = [
  "General Medicine",
  "Cardiology",
  "Dermatology",
  "Pediatrics",
  "Neurology",
  "Orthopedics",
  "Endocrinology",
  "Psychiatry",
  "Ophthalmology",
];

const SLOT_DURATIONS = [15, 20, 30, 45, 60];

export default function AdminEditDoctorModal({ doctor, onSaved, onClose }) {
  const [name, setName] = useState(doctor?.user?.name || "");
  const [specialization, setSpecialization] = useState(doctor?.specialization || "General Medicine");
  const [slotDurationMin, setSlotDurationMin] = useState(doctor?.slotDurationMin || 30);

  const initialSchedule = {};
  const currentWorkingHours = doctor?.workingHours || {};

  DAYS.forEach((d) => {
    const existingRange = currentWorkingHours[d.key];
    if (existingRange && Array.isArray(existingRange) && existingRange[0] && existingRange[1]) {
      initialSchedule[d.key] = {
        active: true,
        start: existingRange[0],
        end: existingRange[1],
      };
    } else {
      initialSchedule[d.key] = {
        active: false,
        start: "09:00",
        end: "17:00",
      };
    }
  });

  const [workingSchedule, setWorkingSchedule] = useState(initialSchedule);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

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

  function toggleDay(dayKey) {
    setWorkingSchedule((prev) => ({
      ...prev,
      [dayKey]: {
        ...prev[dayKey],
        active: !prev[dayKey].active,
      },
    }));
  }

  function updateDayTime(dayKey, field, value) {
    setWorkingSchedule((prev) => ({
      ...prev,
      [dayKey]: {
        ...prev[dayKey],
        [field]: value,
      },
    }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");

    if (!name.trim()) {
      setError("Doctor name cannot be empty");
      return;
    }

    const workingHours = {};
    let activeDaysCount = 0;
    const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

    for (const [day, cfg] of Object.entries(workingSchedule)) {
      if (cfg.active) {
        if (!timeRegex.test(cfg.start) || !timeRegex.test(cfg.end)) {
          setError(`Invalid time format for ${day.toUpperCase()}`);
          return;
        }
        const [sh, sm] = cfg.start.split(":").map(Number);
        const [eh, em] = cfg.end.split(":").map(Number);
        if (sh * 60 + sm >= eh * 60 + em) {
          setError(`Start time must be before end time on ${day.toUpperCase()}`);
          return;
        }
        workingHours[day] = [cfg.start, cfg.end];
        activeDaysCount++;
      }
    }

    if (activeDaysCount === 0) {
      setError("At least one working day must be active in the schedule");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        specialization: specialization.trim() || "General Medicine",
        slotDurationMin: Number(slotDurationMin),
        workingHours,
      };

      const updated = await api(`/admin/doctors/${doctor.id}`, {
        method: "PATCH",
        body: payload,
      });

      if (onSaved) {
        onSaved(updated);
      }
      onClose();
    } catch (err) {
      setError(err.message || "Failed to update doctor profile");
    } finally {
      setSubmitting(false);
    }
  }

  const doctorTitle = formatDoctorName(doctor?.user?.name || "Doctor");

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
        aria-labelledby="edit-doctor-modal-title"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/60 flex items-center justify-between bg-white/40 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[22px] text-teal-700">edit_calendar</span>
            </div>
            <div>
              <h2 id="edit-doctor-modal-title" className="font-manrope font-bold text-base sm:text-lg text-slate-900 leading-tight">
                Edit {doctorTitle}
              </h2>
              <p className="font-sans text-xs text-slate-500 mt-0.5 font-medium">
                Update professional specialization, appointment duration, and weekly schedule
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white/60 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            aria-label="Close edit doctor modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Content Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 sm:p-6 space-y-6 flex-1 font-medium">
          {/* Error Banner */}
          {error && (
            <div className="p-3.5 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs flex items-center gap-2 shadow-xs animate-in fade-in font-bold">
              <span className="material-symbols-outlined text-[18px] text-red-600">error</span>
              <span>{error}</span>
            </div>
          )}

          {/* Section 1: Doctor Profile */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
            <h3 className="font-manrope font-bold text-sm text-slate-900 flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-teal-700">badge</span>
              Profile Details
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Doctor Full Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full vitalis-glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Email Address
                </label>
                <input
                  type="email"
                  value={doctor?.user?.email || ""}
                  disabled
                  className="w-full bg-white/40 border border-white/60 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-500 cursor-not-allowed font-medium opacity-80"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  Specialization <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={specialization}
                  onChange={(e) => setSpecialization(e.target.value)}
                  className="w-full vitalis-glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium"
                  required
                />

                <div className="flex items-center gap-1.5 flex-wrap mt-2">
                  <span className="text-[11px] text-slate-500 font-bold">Suggestions:</span>
                  {SPECIALIZATION_SUGGESTIONS.slice(0, 5).map((spec) => (
                    <button
                      key={spec}
                      type="button"
                      onClick={() => setSpecialization(spec)}
                      className={`text-[11px] px-2.5 py-1 rounded-lg border font-bold transition-all shadow-xs ${
                        specialization === spec
                          ? "vitalis-btn-primary text-white"
                          : "bg-white/60 text-slate-700 hover:bg-white border-white/90"
                      }`}
                    >
                      {spec}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Slot Duration */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-manrope font-bold text-sm text-slate-900 flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-teal-700">schedule</span>
                Consultation Slot Duration
              </h3>
              <span className="text-xs font-bold text-teal-800 font-mono">
                {slotDurationMin} mins / slot
              </span>
            </div>

            <div className="grid grid-cols-5 gap-2">
              {SLOT_DURATIONS.map((dur) => (
                <button
                  key={dur}
                  type="button"
                  onClick={() => setSlotDurationMin(dur)}
                  className={`py-2 px-2 text-center rounded-xl font-manrope font-bold text-xs sm:text-sm transition-all border shadow-xs ${
                    slotDurationMin === dur
                      ? "vitalis-btn-primary text-white ring-2 ring-teal-500/20"
                      : "bg-white/60 text-slate-700 hover:bg-white border-white/90"
                  }`}
                >
                  {dur}m
                </button>
              ))}
            </div>
          </div>

          {/* Warning Banner */}
          <div className="p-4 bg-amber-500/15 border border-amber-500/25 rounded-2xl flex items-start gap-3 text-xs leading-relaxed text-amber-950 font-medium shadow-xs">
            <span className="material-symbols-outlined text-[20px] text-amber-700 shrink-0 mt-0.5">
              info
            </span>
            <div>
              <span className="font-bold block text-amber-950 font-manrope">
                Schedule Modification Advisory
              </span>
              <span>
                Changes immediately affect future bookable consultation slots. Existing confirmed appointments remain scheduled and are not automatically moved.
              </span>
            </div>
          </div>

          {/* Section 3: Day-by-Day Schedule Builder */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
            <h3 className="font-manrope font-bold text-sm text-slate-900 flex items-center gap-2 pb-2 border-b border-slate-200/60">
              <span className="material-symbols-outlined text-[18px] text-teal-700">calendar_month</span>
              Active Practice Working Hours
            </h3>

            <div className="space-y-2.5">
              {DAYS.map((d) => {
                const cfg = workingSchedule[d.key];
                return (
                  <div
                    key={d.key}
                    className={`p-3 rounded-xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs ${
                      cfg.active
                        ? "bg-white/60 backdrop-blur-md border-white/90"
                        : "bg-white/20 border-white/40 opacity-60"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        id={`edit-day-${d.key}`}
                        checked={cfg.active}
                        onChange={() => toggleDay(d.key)}
                        className="w-4 h-4 text-teal-600 rounded border-slate-300 focus:ring-teal-500"
                      />
                      <label
                        htmlFor={`edit-day-${d.key}`}
                        className="font-manrope font-bold text-xs sm:text-sm text-slate-900 cursor-pointer select-none"
                      >
                        {d.label}
                      </label>
                    </div>

                    {cfg.active ? (
                      <div className="flex items-center gap-2 self-end sm:self-auto text-xs">
                        <input
                          type="time"
                          value={cfg.start}
                          onChange={(e) => updateDayTime(d.key, "start", e.target.value)}
                          className="vitalis-glass-input rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none font-bold"
                        />
                        <span className="text-slate-500 font-bold">to</span>
                        <input
                          type="time"
                          value={cfg.end}
                          onChange={(e) => updateDayTime(d.key, "end", e.target.value)}
                          className="vitalis-glass-input rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none font-bold"
                        />
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400 italic self-end sm:self-auto font-medium">
                        Practice Closed
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-200/60">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 hover:bg-white/60 rounded-xl transition-colors"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-6 py-2.5 vitalis-btn-primary disabled:opacity-50 text-white rounded-xl font-sans text-xs sm:text-sm font-bold shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            >
              {submitting ? (
                <>
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                  <span>Saving Changes...</span>
                </>
              ) : (
                <>
                  <span className="material-symbols-outlined text-[18px]">save</span>
                  <span>Save Schedule Changes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
