import { Link } from "react-router-dom";
import { formatDoctorName } from "../utils/formatters";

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

  // Extract medication items from completed visits
  const medications = [];

  appointments.forEach((appt) => {
    if (appt.status !== "COMPLETED") return;

    const doctorName = appt.doctor?.user?.name ? formatDoctorName(appt.doctor.user.name) : null;
    const datePrescribed = appt.slotStart;

    // Primary authoritative source: structured prescription array
    let prescList = [];
    if (Array.isArray(appt.prescription)) {
      prescList = appt.prescription;
    } else if (typeof appt.prescription === "string") {
      try {
        prescList = JSON.parse(appt.prescription);
      } catch {
        prescList = [];
      }
    }

    if (prescList.length > 0) {
      prescList.forEach((p, idx) => {
        if (!p || !p.drug) return;
        medications.push({
          id: `${appt.id}-rx-${idx}`,
          drug: p.drug,
          dose: p.dose || "",
          frequency: p.frequency || "Daily",
          days: p.days || 1,
          instructions: `${p.dose ? `${p.dose} • ` : ""}${p.frequency || "Daily"}${p.days ? ` for ${p.days} days` : ""}`,
          doctorName,
          datePrescribed,
        });
      });
    } else if (appt.postVisitSummary?.medicationSchedule && Array.isArray(appt.postVisitSummary.medicationSchedule)) {
      // Fallback only if structured prescription is absent
      appt.postVisitSummary.medicationSchedule.forEach((item, idx) => {
        if (!item || !item.drug) return;
        medications.push({
          id: `${appt.id}-sched-${idx}`,
          drug: item.drug,
          dose: "",
          frequency: "",
          days: 1,
          instructions: item.instructions || "As directed by physician",
          doctorName,
          datePrescribed,
        });
      });
    }
  });

  return (
    <section id="medications" className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-6 transition-all">
      <div className="flex justify-between items-center mb-5">
        <div className="flex items-center gap-2">
          <h3 className="font-manrope font-bold text-lg text-slate-900">Medications</h3>
          {medications.length > 0 && (
            <span className="font-sans text-xs text-teal-800 font-bold bg-teal-500/15 px-2.5 py-0.5 rounded-full border border-teal-500/20 shadow-xs">
              {medications.length} active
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

      {medications.length === 0 ? (
        <div className="text-center py-8 bg-white/50 backdrop-blur-md rounded-xl border border-white/80 shadow-xs">
          <div className="w-10 h-10 rounded-full bg-teal-500/10 text-teal-700 flex items-center justify-center mx-auto mb-2 border border-teal-500/20 shadow-xs">
            <span className="material-symbols-outlined text-[20px]">pill</span>
          </div>
          <p className="font-sans text-sm text-slate-800 font-semibold">No Active Medications</p>
          <p className="font-sans text-xs text-slate-500 mt-0.5 max-w-xs mx-auto">
            Prescriptions and dosage instructions provided during consultations will appear here.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          {medications.slice(0, 3).map((med) => (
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
                {med.doctorName && (
                  <p className="font-sans text-[11px] text-slate-500 mt-1">
                    Prescribed by {med.doctorName}
                  </p>
                )}
                <div className="mt-2.5 inline-flex items-center gap-1.5 text-teal-900 font-sans text-xs font-semibold bg-teal-500/15 px-2.5 py-0.5 rounded-md border border-teal-500/25 shadow-xs">
                  <span className="material-symbols-outlined text-[14px] text-teal-700">schedule</span>
                  <span>Active Regimen</span>
                </div>
              </div>
            </div>
          ))}

          {medications.length > 3 && (
            <Link
              to="/patient/medications"
              className="w-full text-center py-2.5 bg-white/70 hover:bg-white/90 text-teal-800 rounded-xl text-xs font-semibold transition-all block border border-white/90 shadow-xs"
            >
              +{medications.length - 3} more medications &rarr;
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
