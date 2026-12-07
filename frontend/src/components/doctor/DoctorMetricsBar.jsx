import { getClinicDateKey, getClinicTodayDateStr } from "../../utils/formatters";
import { getAiUrgencyInfo, splitBookedAppointments } from "../../utils/clinicalHelpers";

export default function DoctorMetricsBar({ appointments = [], loading = false }) {
  if (loading) {
    return (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="vitalis-glass-card rounded-2xl p-4 animate-pulse flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-teal-500/10"></div>
            <div className="space-y-2 flex-1">
              <div className="h-3 w-16 bg-slate-200/60 rounded"></div>
              <div className="h-6 w-10 bg-slate-200/80 rounded"></div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  const todayStr = getClinicTodayDateStr();

  const isToday = (isoDate) => {
    if (!isoDate) return false;
    return getClinicDateKey(isoDate) === todayStr;
  };

  const bookedAppts = appointments.filter((a) => a.status === "BOOKED");
  const { activeUpcoming, overdue } = splitBookedAppointments(appointments);
  const todayConsultations = activeUpcoming.filter((a) => isToday(a.slotStart));
  const todayOverdueCount = overdue.filter((a) => isToday(a.slotStart)).length;
  const urgentCases = activeUpcoming.filter((a) => {
    const info = getAiUrgencyInfo(a);
    return info.isAssessed && (info.urgency === "HIGH" || info.urgency === "MEDIUM");
  });
  const unassessedBookedCount = activeUpcoming.filter((a) => !getAiUrgencyInfo(a).isAssessed).length;
  const completedToday = appointments.filter((a) => a.status === "COMPLETED" && (isToday(a.slotStart) || isToday(a.updatedAt)));

  const stats = [
    {
      label: "Today's Consultations",
      value: todayConsultations.length,
      icon: "calendar_today",
      color: "bg-sky-500/15 text-sky-800 border-sky-500/25",
      indicator:
        todayConsultations.length > 0
          ? `${todayConsultations.length} upcoming/ongoing${todayOverdueCount > 0 ? ` · ${todayOverdueCount} overdue` : ""}`
          : todayOverdueCount > 0
          ? `${todayOverdueCount} overdue today`
          : "No upcoming visits today",
    },
    {
      label: "AI-Assessed Priority",
      value: urgentCases.length,
      icon: "priority_high",
      color: urgentCases.length > 0 ? "bg-red-500/15 text-red-800 border-red-500/25" : "bg-teal-500/10 text-teal-800 border-teal-500/20",
      indicator:
        urgentCases.length > 0
          ? "High/Medium active triage"
          : unassessedBookedCount > 0
          ? `${unassessedBookedCount} unassessed pending review`
          : "All assessed active cases stable",
    },
    {
      label: "Pending Charting",
      value: bookedAppts.length,
      icon: "edit_note",
      color: "bg-teal-500/15 text-teal-800 border-teal-500/25",
      indicator:
        overdue.length > 0
          ? `${activeUpcoming.length} upcoming · ${overdue.length} overdue`
          : `${activeUpcoming.length} active in queue`,
    },
    {
      label: "Completed Visits",
      value: completedToday.length,
      icon: "task_alt",
      color: "bg-emerald-500/15 text-emerald-800 border-emerald-500/25",
      indicator: `${appointments.filter(a => a.status === "COMPLETED").length} total history`,
    },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
      {stats.map((stat, idx) => (
        <div
          key={idx}
          className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-4 sm:p-5 transition-all flex items-start gap-3 sm:gap-4 shadow-sm"
        >
          <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center border shrink-0 shadow-xs ${stat.color}`}>
            <span className="material-symbols-outlined text-[22px] sm:text-[24px]">
              {stat.icon}
            </span>
          </div>
          <div className="min-w-0">
            <p className="font-sans text-xs text-slate-600 font-bold truncate">
              {stat.label}
            </p>
            <p className="font-manrope font-extrabold text-xl sm:text-2xl text-slate-900 mt-0.5">
              {stat.value}
            </p>
            <p className="font-sans text-[11px] text-slate-500 mt-0.5 truncate font-medium">
              {stat.indicator}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}
