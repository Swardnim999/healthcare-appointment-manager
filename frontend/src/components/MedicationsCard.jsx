import { Link } from "react-router-dom";
import { formatDoctorName } from "../utils/formatters";
import { extractClassifiedMedications } from "../utils/clinicalHelpers";

export default function MedicationsCard({ appointments = [], loading }) {
  if (loading) {
    return (
      <section id="medications" className="bg-surface rounded-2xl border border-outline-variant/40 shadow-card p-6 animate-pulse">
        <div className="flex justify-between items-center mb-6">
          <div className="h-6 w-32 bg-surface-container-low rounded"></div>
        </div>
        <div className="space-y-4">
          <div className="h-20 bg-surface-container-low rounded-xl"></div>
          <div className="h-20 bg-surface-container-low rounded-xl"></div>
        </div>
      </section>
    );
  }

  const { all, active, expired, unknown } = extractClassifiedMedications(appointments);
  const prioritizedMeds = [...active, ...unknown, ...expired];

  return (
    <section id="medications" className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-6 transition-all">
      <div className="flex justify-between items-center mb-5">
        <div className="flex items-center gap-2 flex-wrap">
          <h3 className="font-manrope font-bold text-lg text-slate-900">Medications</h3>
          {active.length > 0 && (
            <span className="font-sans text-xs text-teal-800 font-bold bg-teal-500/15 px-2.5 py-0.5 rounded-full border border-teal-500/20 shadow-xs">
              {active.length} active
            </span>
          )}
          {active.length === 0 && expired.length > 0 && (
            <span className="font-sans text-xs text-slate-700 font-bold bg-slate-200/70 px-2.5 py-0.5 rounded-full border border-slate-300 shadow-xs">
              {expired.length} past
            </span>
          )}
        </div>
        <Link
          to="/patient/medications"
          className="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:underline flex items-center gap-0.5 transition-colors"
        >
          <span>View All</span>
          <span className="material-symbols-outlined text-[14px]">chevron_right</span>
        </Link>
      </div>

      {prioritizedMeds.length === 0 ? (
        <div className="text-center py-8 bg-white/50 backdrop-blur-md rounded-xl border border-white/80 shadow-xs">
          <div className="w-10 h-10 rounded-full bg-teal-500/10 text-teal-700 flex items-center justify-center mx-auto mb-2 border border-teal-500/20 shadow-xs">
            <span className="material-symbols-outlined text-[20px]">pill</span>
          </div>
          <p className="font-sans text-sm text-slate-800 font-semibold">No Medications Recorded</p>
          <p className="font-sans text-xs text-slate-500 mt-0.5 max-w-xs mx-auto">
            Prescriptions and dosage instructions provided during consultations will appear here.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          {prioritizedMeds.slice(0, 3).map((med) => {
            const doctorName = med.appointment?.doctor?.user?.name
              ? formatDoctorName(med.appointment.doctor.user.name)
              : null;
            const status = med.lifecycle.status;
            const badgeStyle =
              status === "ACTIVE"
                ? "text-teal-900 bg-teal-500/15 border-teal-500/25"
                : status === "EXPIRED"
                ? "text-slate-700 bg-slate-200/80 border-slate-300"
                : "text-amber-900 bg-amber-500/15 border-amber-500/25";
            const badgeIcon =
              status === "ACTIVE" ? "schedule" : status === "EXPIRED" ? "history" : "help_outline";
            const badgeLabel =
              status === "ACTIVE"
                ? "Active Regimen"
                : status === "EXPIRED"
                ? "Past Regimen"
                : "Duration Unspecified";

            return (
              <div
                key={med.id}
                className="bg-white/50 backdrop-blur-md p-4 rounded-xl border border-white/80 flex items-start gap-3.5 transition-all hover:bg-white/70 hover:border-white shadow-xs"
              >
                <div className="w-9 h-9 rounded-xl bg-teal-500/15 text-teal-800 border border-teal-500/25 flex items-center justify-center flex-shrink-0 mt-0.5 shadow-xs">
                  <span className="material-symbols-outlined text-[20px]">pill</span>
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="font-manrope font-bold text-sm text-slate-900 truncate">{med.drug}</h4>
                  <p className="font-sans text-xs text-slate-600 mt-0.5 line-clamp-2">
                    {med.instructions}
                  </p>
                  {doctorName && (
                    <p className="font-sans text-[11px] text-slate-500 mt-1">
                      Prescribed by {doctorName}
                    </p>
                  )}
                  <div className={`mt-2.5 inline-flex items-center gap-1.5 font-sans text-xs font-semibold px-2.5 py-0.5 rounded-md border shadow-xs ${badgeStyle}`}>
                    <span className="material-symbols-outlined text-[14px]">{badgeIcon}</span>
                    <span>{badgeLabel}</span>
                  </div>
                </div>
              </div>
            );
          })}

          {all.length > 3 && (
            <Link
              to="/patient/medications"
              className="w-full text-center py-2.5 bg-white/70 hover:bg-white/90 text-teal-800 rounded-xl text-xs font-semibold transition-all block border border-white/90 shadow-xs"
            >
              +{all.length - 3} more prescriptions &rarr;
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
