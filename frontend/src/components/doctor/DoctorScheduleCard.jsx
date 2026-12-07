import { CLINIC_TIMEZONE_LABEL } from "../../utils/formatters";

const DAY_NAMES = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

export default function DoctorScheduleCard({ doctorProfile, loading = false, onEditSchedule }) {
  if (loading) {
    return (
      <div className="vitalis-glass-card rounded-2xl p-5 animate-pulse space-y-4 shadow-sm">
        <div className="h-4 w-32 bg-slate-200/60 rounded"></div>
        <div className="space-y-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-6 bg-slate-200/80 rounded"></div>
          ))}
        </div>
      </div>
    );
  }

  const workingHours = doctorProfile?.workingHours || {};
  const leaves = Array.isArray(doctorProfile?.leaves) ? doctorProfile.leaves : [];
  const slotMin = doctorProfile?.slotDurationMin || 30;

  const daysOrder = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const activeDays = daysOrder.filter((d) => workingHours[d] && workingHours[d][0] && workingHours[d][1]);

  return (
    <div className="vitalis-glass-card rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm">
      {/* Header with Edit Schedule Action */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-800 flex items-center justify-center border border-teal-500/25 shadow-xs">
            <span className="material-symbols-outlined text-[22px]">timer</span>
          </div>
          <div>
            <h3 className="font-manrope font-bold text-sm sm:text-base text-slate-900">
              Practice Schedule & Hours
            </h3>
            <p className="font-sans text-xs text-slate-600 font-medium">
              Consultation Slot: <strong className="text-slate-900">{slotMin} mins</strong>
            </p>
          </div>
        </div>

        {onEditSchedule && (
          <button
            type="button"
            onClick={onEditSchedule}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 vitalis-btn-secondary text-teal-900 rounded-xl text-xs font-bold shadow-xs shrink-0"
            title="Edit weekly consultation days and slot duration"
          >
            <span className="material-symbols-outlined text-[16px] text-teal-700">edit_calendar</span>
            <span>Edit Schedule</span>
          </button>
        )}
      </div>

      {/* Working Days List */}
      <div>
        <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2.5">
          Regular Consultation Hours ({CLINIC_TIMEZONE_LABEL})
        </h4>
        <div className="space-y-1.5 text-xs">
          {activeDays.length > 0 ? (
            activeDays.map((d) => (
              <div
                key={d}
                className="flex items-center justify-between py-2 px-3.5 rounded-xl bg-white/50 backdrop-blur-md border border-white/80 shadow-xs"
              >
                <span className="font-bold text-slate-800">{DAY_NAMES[d]}</span>
                <span className="text-teal-950 font-mono text-[11px] font-bold">
                  {workingHours[d][0]} – {workingHours[d][1]}
                </span>
              </div>
            ))
          ) : (
            <p className="text-xs text-slate-500 italic p-3 bg-white/40 rounded-xl font-medium border border-white/60">
              No weekly hours configured. Click "Edit Schedule" to add your hours.
            </p>
          )}
        </div>
      </div>

      {/* Leaves & Blocked Dates */}
      <div>
        <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2.5 flex items-center justify-between">
          <span>Scheduled Leave & Blocked Dates</span>
          {leaves.length > 0 && (
            <span className="text-[10px] bg-red-500/15 text-red-900 border border-red-500/25 font-bold px-2 py-0.5 rounded-full shadow-xs">
              {leaves.length}
            </span>
          )}
        </h4>

        {leaves.length > 0 ? (
          <div className="space-y-1.5 text-xs">
            {leaves.slice(0, 3).map((leave) => (
              <div
                key={leave.id || leave.date}
                className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-between gap-2 shadow-xs"
              >
                <div className="flex items-center gap-1.5 text-red-900 font-bold">
                  <span className="material-symbols-outlined text-[16px] text-red-600">event_busy</span>
                  <span>{leave.date}</span>
                </div>
                {leave.reason && (
                  <span className="text-[11px] text-red-800/80 truncate max-w-[120px] font-medium">
                    {leave.reason}
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="p-3 bg-white/40 rounded-xl text-center text-xs text-slate-600 font-medium border border-white/60">
            <span className="text-emerald-800 font-bold flex items-center justify-center gap-1">
              <span className="material-symbols-outlined text-[16px] text-emerald-600">check_circle</span>
              No active leaves scheduled
            </span>
          </div>
        )}
      </div>

      {/* Sync tip */}
      <div className="p-3.5 bg-teal-500/10 rounded-2xl border border-teal-500/20 text-[11px] text-slate-700 leading-relaxed flex items-start gap-2.5 shadow-xs">
        <span className="material-symbols-outlined text-[18px] text-teal-700 shrink-0 mt-0.5">
          sync_alt
        </span>
        <span className="font-medium">
          Practice working hours and approved leaves are synchronized with your Google Calendar to prevent scheduling conflicts.
        </span>
      </div>
    </div>
  );
}
