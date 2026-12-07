import { useState } from "react";
import { Link } from "react-router-dom";
import { formatClinicDate, formatDoctorName } from "../utils/formatters";
import { isAiSummaryFallback, classifyAppointmentTemporal } from "../utils/clinicalHelpers";

export default function RecentAppointmentsList({ appointments = [], loading }) {
  const [expandedId, setExpandedId] = useState(null);

  if (loading) {
    return (
      <section id="appointments" className="vitalis-glass-card rounded-2xl p-6 animate-pulse">
        <div className="h-6 w-48 bg-white/60 rounded mb-6"></div>
        <div className="space-y-3">
          <div className="h-16 bg-white/60 rounded-xl"></div>
          <div className="h-16 bg-white/60 rounded-xl"></div>
        </div>
      </section>
    );
  }

  return (
    <section id="appointments" className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-6 transition-all">
      <div className="flex justify-between items-center mb-5">
        <div className="flex items-center gap-2">
          <h3 className="font-manrope font-bold text-lg text-slate-900">Recent Appointments</h3>
          {appointments.length > 0 && (
            <span className="font-sans text-xs text-slate-500 font-semibold">
              ({appointments.length})
            </span>
          )}
        </div>
        <Link
          to="/patient/appointments"
          className="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:underline flex items-center gap-0.5 transition-colors"
        >
          <span>View All</span>
          <span className="material-symbols-outlined text-[14px]">chevron_right</span>
        </Link>
      </div>

      {appointments.length === 0 ? (
        <div className="text-center py-8 bg-white/50 backdrop-blur-md rounded-xl border border-white/80 shadow-xs">
          <div className="w-10 h-10 rounded-full bg-teal-500/10 text-teal-700 flex items-center justify-center mx-auto mb-2 border border-teal-500/20 shadow-xs">
            <span className="material-symbols-outlined text-[20px]">history</span>
          </div>
          <p className="font-sans text-sm text-slate-800 font-semibold">No past appointments</p>
          <p className="font-sans text-xs text-slate-500 mt-0.5">
            Your completed consultations and visit summaries will be listed here.
          </p>
        </div>
      ) : (
        <div className="flex flex-col divide-y divide-slate-200/60">
          {appointments.slice(0, 5).map((a) => {
            const formattedDate = formatClinicDate(a.slotStart, {
              month: "short",
              day: "numeric",
              year: "numeric",
            });
            const doctorName = formatDoctorName(a.doctor?.user?.name);
            const specialization = a.doctor?.specialization || "Clinical Consultation";
            const isExpanded = expandedId === a.id;

            return (
              <div key={a.id} className="py-3.5 first:pt-0 last:pb-0 group">
                <div
                  onClick={() => setExpandedId(isExpanded ? null : a.id)}
                  className="flex items-center justify-between p-2.5 rounded-xl hover:bg-white/60 transition-all cursor-pointer"
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      setExpandedId(isExpanded ? null : a.id);
                    }
                  }}
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-teal-500/15 text-teal-800 flex items-center justify-center font-bold text-xs border border-teal-500/20 flex-shrink-0 group-hover:bg-teal-500/25 group-hover:text-teal-900 transition-all shadow-xs">
                      <span className="material-symbols-outlined text-[20px]">stethoscope</span>
                    </div>
                    <div>
                      <h4 className="font-manrope font-bold text-sm text-slate-900 group-hover:text-teal-800 transition-colors">
                        {doctorName}
                      </h4>
                      <p className="font-sans text-xs text-slate-600">
                        {specialization} • <span className="font-semibold text-slate-800">{formattedDate}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    {(() => {
                      const cls = classifyAppointmentTemporal(a);
                      const isOverdue = cls === "OVERDUE";
                      return (
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider shadow-xs ${
                            a.status === "COMPLETED"
                              ? "bg-emerald-500/15 text-emerald-800 border border-emerald-500/25"
                              : isOverdue
                              ? "bg-amber-500/15 text-amber-900 border border-amber-500/25"
                              : a.status === "CANCELLED" || a.status === "CANCELLED_BY_LEAVE"
                              ? "bg-slate-200/80 text-slate-700 border border-slate-300"
                              : "bg-teal-500/15 text-teal-800 border border-teal-500/25"
                          }`}
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                          {isOverdue ? "Past / Overdue" : a.status}
                        </span>
                      );
                    })()}
                    <span
                      className={`material-symbols-outlined text-slate-400 group-hover:text-teal-800 transition-transform duration-200 ${
                        isExpanded ? "rotate-90 text-teal-800" : ""
                      }`}
                    >
                      chevron_right
                    </span>
                  </div>
                </div>

                {/* Expanded Visit Summary / Notes */}
                {isExpanded && (
                  <div className="mt-2 ml-4 sm:ml-14 p-4 bg-white/60 backdrop-blur-md rounded-xl border border-white/90 text-xs sm:text-sm space-y-2 animate-in fade-in duration-150 shadow-xs">
                    <p className="font-manrope font-bold text-xs text-slate-900 uppercase tracking-wider">
                      {isAiSummaryFallback(a.postVisitSummary)
                        ? "Standard Visit Care Note (AI Summary Unavailable)"
                        : "Visit Summary (AI-Assisted)"}
                    </p>
                    {a.postVisitSummary?.summary ? (
                      <p className="text-slate-700 leading-relaxed font-medium">{a.postVisitSummary.summary}</p>
                    ) : (
                      <p className="text-slate-500 italic">No post-visit notes recorded.</p>
                    )}

                    {Array.isArray(a.prescription) && a.prescription.length > 0 ? (
                      <div className="mt-2 pt-2 border-t border-slate-200/60">
                        <p className="font-bold text-xs text-slate-900 mb-1">Prescribed Medications:</p>
                        <ul className="list-disc list-inside space-y-0.5 text-slate-700 text-xs font-medium">
                          {a.prescription.map((m, idx) => (
                            <li key={idx}>
                              <strong>{m.drug}</strong>: {m.dose} • {m.frequency} ({m.days} days)
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : a.postVisitSummary?.medicationSchedule && a.postVisitSummary.medicationSchedule.length > 0 ? (
                      <div className="mt-2 pt-2 border-t border-slate-200/60">
                        <p className="font-bold text-xs text-slate-900 mb-1">Prescribed Medications:</p>
                        <ul className="list-disc list-inside space-y-0.5 text-slate-700 text-xs font-medium">
                          {a.postVisitSummary.medicationSchedule.map((m, idx) => (
                            <li key={idx}>
                              <strong>{m.drug}</strong>: {m.instructions}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}

          {appointments.length > 5 && (
            <div className="pt-3">
              <Link
                to="/patient/appointments"
                className="w-full text-center py-2.5 bg-white/70 hover:bg-white/90 text-teal-800 rounded-xl text-xs font-semibold transition-all block border border-white/90 shadow-xs"
              >
                View all {appointments.length} appointments &rarr;
              </Link>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
