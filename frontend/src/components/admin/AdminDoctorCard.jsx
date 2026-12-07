import { CLINIC_TIMEZONE_LABEL, formatDoctorName, getDoctorInitials } from "../../utils/formatters";

const ALL_DAYS = [
  { key: "mon", label: "Mon" },
  { key: "tue", label: "Tue" },
  { key: "wed", label: "Wed" },
  { key: "thu", label: "Thu" },
  { key: "fri", label: "Fri" },
  { key: "sat", label: "Sat" },
  { key: "sun", label: "Sun" },
];

export default function AdminDoctorCard({ doctor, onEdit, onScheduleLeave }) {
  if (!doctor) return null;

  const doctorName = formatDoctorName(doctor.user?.name || "Doctor");
  const initials = getDoctorInitials(doctor.user?.name || "Doctor");
  const email = doctor.user?.email || "";
  const specialization = doctor.specialization || "General Medicine";
  const slotMin = doctor.slotDurationMin || 30;
  const workingHours = doctor.workingHours || {};
  const leaves = Array.isArray(doctor.leaves) ? doctor.leaves : [];

  return (
    <div className="vitalis-glass-card rounded-3xl p-5 sm:p-6 transition-all shadow-sm space-y-5">
      {/* Top Row: Doctor Info, Specialization & Slot Duration */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-extrabold text-base shrink-0 shadow-xs">
            {initials}
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
                {doctorName}
              </h3>
              <span className="inline-block text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 bg-teal-500/15 text-teal-900 rounded-md border border-teal-500/25">
                {specialization}
              </span>
            </div>
            <p className="font-sans text-xs text-slate-500 mt-0.5 font-medium">{email}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-white/50 border border-white/80 text-slate-800 rounded-xl text-xs font-bold shadow-xs">
            <span className="material-symbols-outlined text-[16px] text-teal-700">schedule</span>
            <span>Slot: <strong>{slotMin}m</strong></span>
          </span>

          {leaves.length > 0 ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-500/15 text-red-900 border border-red-500/25 rounded-xl text-xs font-bold shadow-xs">
              <span className="material-symbols-outlined text-[14px] text-red-600">event_busy</span>
              <span>{leaves.length} {leaves.length === 1 ? "Leave" : "Leaves"}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-500/15 text-emerald-900 border border-emerald-500/25 rounded-xl text-xs font-bold shadow-xs">
              <span className="material-symbols-outlined text-[14px] text-emerald-700">check_circle</span>
              <span>Active</span>
            </span>
          )}
        </div>
      </div>

      {/* Middle: Weekly Operating Schedule Badges */}
      <div className="bg-white/40 rounded-2xl p-3 sm:p-4 border border-white/60 space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-600 font-medium pb-1 border-b border-slate-200/60">
          <span className="flex items-center gap-1.5 font-bold text-slate-900">
            <span className="material-symbols-outlined text-[16px] text-teal-700">timer</span>
            Weekly Consultation Hours ({CLINIC_TIMEZONE_LABEL})
          </span>
          <span className="text-[11px] text-slate-500 font-medium">
            {slotMin}-minute consultation slots
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
          {ALL_DAYS.map((d) => {
            const hours = workingHours[d.key];
            const isOpen = hours && Array.isArray(hours) && hours[0] && hours[1];

            return (
              <div
                key={d.key}
                className={`p-2.5 rounded-xl border text-center transition-all shadow-xs ${
                  isOpen
                    ? "bg-white/75 border-white/90 text-slate-900"
                    : "bg-white/25 border-white/40 opacity-75 text-slate-500"
                }`}
              >
                <span className="text-[11px] font-bold uppercase tracking-wider block text-slate-900">
                  {d.label}
                </span>
                <span className="text-[11px] font-mono font-bold block mt-0.5 whitespace-nowrap text-teal-950">
                  {isOpen ? `${hours[0]}–${hours[1]}` : "Closed"}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Leaves Preview (if any) */}
      {leaves.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto text-xs py-1">
          <span className="text-slate-600 font-bold text-[11px] uppercase tracking-wider shrink-0">
            Upcoming Leaves:
          </span>
          {leaves.map((l) => (
            <span
              key={l.id || l.date}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-500/15 text-red-900 rounded-xl border border-red-500/25 text-xs shrink-0 font-bold shadow-xs"
            >
              <span className="material-symbols-outlined text-[14px] text-red-600">event_busy</span>
              <span>{l.date}</span>
              {l.reason && <span className="opacity-75 font-normal">({l.reason})</span>}
            </span>
          ))}
        </div>
      )}

      {/* Bottom Actions */}
      <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200/60">
        <button
          type="button"
          onClick={() => onScheduleLeave && onScheduleLeave(doctor)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-500/15 border border-red-500/25 rounded-xl transition-all shadow-xs focus:outline-none focus:ring-2 focus:ring-red-400 bg-white/50"
        >
          <span className="material-symbols-outlined text-[16px] text-red-600">event_busy</span>
          <span>Mark Leave</span>
        </button>

        <button
          type="button"
          onClick={() => onEdit && onEdit(doctor)}
          className="inline-flex items-center gap-1.5 px-4 py-2 vitalis-btn-primary rounded-xl text-xs font-bold shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40"
        >
          <span className="material-symbols-outlined text-[16px]">edit_calendar</span>
          <span>Edit Doctor & Schedule</span>
        </button>
      </div>
    </div>
  );
}
