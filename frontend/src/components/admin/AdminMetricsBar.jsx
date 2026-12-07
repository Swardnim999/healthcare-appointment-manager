export default function AdminMetricsBar({ analytics, loading }) {
  if (loading) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4 mb-6">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div
            key={i}
            className="vitalis-glass-card rounded-2xl p-4 animate-pulse space-y-2 shadow-xs"
          >
            <div className="w-8 h-8 rounded-xl bg-white/60"></div>
            <div className="h-6 w-16 bg-white/60 rounded"></div>
            <div className="h-3 w-20 bg-white/40 rounded"></div>
          </div>
        ))}
      </div>
    );
  }

  const totalPatients = analytics?.totalPatients || 0;
  const totalDoctors = analytics?.totalDoctors || 0;
  const totalAppointments = analytics?.totalAppointments || 0;
  const activeQueueCount = analytics?.activeQueueCount ?? analytics?.bookedCount ?? 0;
  const upcomingCount = analytics?.upcomingCount ?? activeQueueCount;
  const ongoingCount = analytics?.ongoingCount || 0;
  const overdueCount = analytics?.overdueCount || 0;
  const completedCount = analytics?.completedCount || 0;
  const cancelledCount = analytics?.cancelledCount || 0;

  const metrics = [
    {
      label: "Total Patients",
      value: totalPatients,
      subtext: "Registered intake",
      icon: "person",
      bgClass: "bg-teal-500/15 text-teal-900 border-teal-500/25",
    },
    {
      label: "Clinic Doctors",
      value: totalDoctors,
      subtext: "Active practitioners",
      icon: "medical_services",
      bgClass: "bg-sky-500/15 text-sky-950 border-sky-500/25",
    },
    {
      label: "Total Bookings",
      value: totalAppointments,
      subtext: "All-time visits",
      icon: "calendar_month",
      bgClass: "bg-blue-500/15 text-blue-950 border-blue-500/25",
    },
    {
      label: "Active Queue",
      value: activeQueueCount,
      subtext:
        overdueCount > 0
          ? `${upcomingCount} upcoming · ${overdueCount} overdue`
          : `${upcomingCount} upcoming · ${ongoingCount} ongoing`,
      icon: "pending_actions",
      bgClass: "bg-amber-500/15 text-amber-950 border-amber-500/25",
    },
    {
      label: "Completed Visits",
      value: completedCount,
      subtext: "Clinical summaries sent",
      icon: "task_alt",
      bgClass: "bg-emerald-500/15 text-emerald-900 border-emerald-500/25",
    },
    {
      label: "Cancelled / Leave",
      value: cancelledCount,
      subtext: "Released slots",
      icon: "event_busy",
      bgClass: "bg-red-500/15 text-red-900 border-red-500/25",
    },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4 mb-6">
      {metrics.map((m, idx) => (
        <div
          key={idx}
          className="vitalis-glass-card rounded-2xl p-4 transition-all shadow-xs flex flex-col justify-between"
        >
          <div className="flex items-center justify-between gap-2">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center border shrink-0 ${m.bgClass}`}
            >
              <span className="material-symbols-outlined text-[20px]">{m.icon}</span>
            </div>
            <span className="font-manrope font-bold text-xl sm:text-2xl text-slate-900 tracking-tight">
              {m.value}
            </span>
          </div>

          <div className="mt-3">
            <p className="font-manrope font-bold text-xs text-slate-900 truncate">
              {m.label}
            </p>
            <p className="font-sans text-[11px] text-slate-500 truncate mt-0.5 font-medium">
              {m.subtext}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}
