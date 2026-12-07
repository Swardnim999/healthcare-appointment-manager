import { useEffect } from "react";
import { CLINIC_TIMEZONE_LABEL, formatClinicDate, formatClinicTime } from "../../utils/formatters";
import { getAiUrgencyInfo, isAiSummaryFallback } from "../../utils/clinicalHelpers";

export default function DoctorCompletedVisitModal({ appointment, onClose }) {
  useEffect(() => {
    document.body.style.overflow = "hidden";
    function handleKeyDown(e) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = "unset";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  if (!appointment) return null;

  const { patient, slotStart, slotEnd, clinicalNotes, prescription, postVisitSummary, preVisitSummary } = appointment;
  const urgencyInfo = getAiUrgencyInfo(appointment);

  const formattedDate = formatClinicDate(slotStart);
  const formattedTime = `${formatClinicTime(slotStart)} (${CLINIC_TIMEZONE_LABEL})`;

  const patientInitials = patient?.name
    ? patient.name
        .split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "PT";

  const meds = Array.isArray(prescription) ? prescription : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="vitalis-glass-modal rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="completed-visit-title"
      >
        {/* Modal Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/60 flex items-center justify-between bg-white/40 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-800 flex items-center justify-center border border-emerald-500/25 shadow-xs">
              <span className="material-symbols-outlined text-[22px]">task_alt</span>
            </div>
            <div>
              <h2 id="completed-visit-title" className="font-manrope font-bold text-base sm:text-lg text-slate-900 leading-tight">
                Completed Visit Summary Chart
              </h2>
              <p className="font-sans text-xs text-slate-600 mt-0.5 font-medium">
                Session with <span className="font-bold text-slate-900">{patient?.name}</span> · {formattedDate}, {formattedTime}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-white/60 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            aria-label="Close completed visit modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Modal Scrollable Workspace */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 sm:space-y-5 flex-1">
          {/* Section 1: Patient / Appointment Context Card */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-200/60">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-900 border border-emerald-500/25 flex items-center justify-center font-manrope font-extrabold text-xs shrink-0 shadow-xs">
                  {patientInitials}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                      {patient?.name}
                    </span>
                    <span className="text-[10px] font-bold text-emerald-900 bg-emerald-500/15 border border-emerald-500/25 px-2.5 py-0.5 rounded-full flex items-center gap-1 shadow-xs">
                      <span className="material-symbols-outlined text-[13px]">check_circle</span>
                      Visit Completed
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 font-sans font-medium">
                    {patient?.email || "patient@clinic.test"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 text-xs text-teal-900 bg-teal-500/15 px-3 py-1 rounded-xl border border-teal-500/25 font-bold shadow-xs">
                  <span className="material-symbols-outlined text-[16px] text-teal-700">schedule</span>
                  <span>{formattedDate} · {formattedTime}</span>
                </div>
                <span
                  className={`text-[11px] font-bold tracking-wide uppercase px-2.5 py-0.5 rounded-full border shadow-xs ${urgencyInfo.badgeClass}`}
                  title={urgencyInfo.isAssessed
                    ? "Urgency level assessed by AI pre-visit analysis from patient symptoms"
                    : "AI assessment unavailable — clinician review required."}
                >
                  {urgencyInfo.shortLabel}
                </span>
              </div>
            </div>

            {preVisitSummary?.chiefComplaint && (
              <div className="mt-3 text-xs text-slate-700 flex items-start gap-2 font-medium">
                <span className="material-symbols-outlined text-[18px] text-teal-700 shrink-0 mt-0.5">
                  psychology
                </span>
                <div>
                  <strong className="text-slate-900">Initial Chief Complaint:</strong> {preVisitSummary.chiefComplaint}
                </div>
              </div>
            )}
          </div>

          {/* Section 2: AI-Generated Patient Discharge Summary Card */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-teal-500/15 text-teal-800 border border-teal-500/25 flex items-center justify-center shadow-xs">
                <span className="material-symbols-outlined text-[18px]">auto_awesome</span>
              </div>
              <h3 className="font-manrope font-bold text-xs sm:text-sm text-slate-900">
                {isAiSummaryFallback(postVisitSummary)
                  ? "Standard Patient Care Note (AI Summary Unavailable)"
                  : "Synthesized Patient Care Summary (AI-Assisted)"}
              </h3>
            </div>

            {postVisitSummary?.summary ? (
              <div className="p-4 bg-teal-500/10 rounded-2xl border border-teal-500/20 text-xs sm:text-sm shadow-xs">
                <p className="text-slate-800 leading-relaxed whitespace-pre-wrap font-medium">
                  {postVisitSummary.summary}
                </p>

                {((postVisitSummary.keyInstructions && postVisitSummary.keyInstructions.length > 0) || (postVisitSummary.followUpSteps && postVisitSummary.followUpSteps.length > 0)) && (
                  <div className="mt-3.5 pt-3 border-t border-teal-500/20">
                    <span className="font-manrope font-bold text-[11px] uppercase tracking-wider text-slate-700 block mb-1.5">
                      Key Discharge Instructions Provided:
                    </span>
                    <ul className="list-disc list-inside space-y-1 text-slate-800 pl-1 text-xs font-medium">
                      {(postVisitSummary.keyInstructions || postVisitSummary.followUpSteps || []).map((inst, idx) => (
                        <li key={idx} className="leading-relaxed">
                          {inst}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 bg-white/40 rounded-xl text-center text-xs text-slate-500 italic font-medium border border-white/60">
                No AI summary was generated for this consultation.
              </div>
            )}
          </div>

          {/* Section 3: Clinical Notes & Findings Card */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-2 shadow-xs">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-teal-700">
                edit_note
              </span>
              <h3 className="font-manrope font-bold text-xs sm:text-sm text-slate-900">
                Doctor's Clinical Notes & Observations
              </h3>
            </div>

            <div className="p-4 bg-white/50 backdrop-blur-md rounded-xl border border-white/80 text-xs sm:text-sm text-slate-900 leading-relaxed whitespace-pre-wrap font-medium">
              {clinicalNotes || "No raw clinical notes recorded."}
            </div>
          </div>

          {/* Section 4: Prescriptions & Medication Schedule Card */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-teal-700">
                medication
              </span>
              <h3 className="font-manrope font-bold text-xs sm:text-sm text-slate-900">
                Prescribed Medications ({meds.length})
              </h3>
            </div>

            {meds.length > 0 ? (
              <div className="space-y-2.5">
                {meds.map((med, idx) => (
                  <div
                    key={idx}
                    className="p-3 sm:p-3.5 bg-white/50 backdrop-blur-md rounded-xl border border-white/80 flex items-center justify-between gap-3 text-xs shadow-xs"
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-teal-900 bg-teal-500/15 border border-teal-500/25 px-2 py-1 rounded-md shrink-0">
                        Rx #{idx + 1}
                      </span>
                      <div>
                        <p className="font-manrope font-bold text-xs sm:text-sm text-slate-900">
                          {med.drug}
                        </p>
                        <p className="text-[11px] text-slate-600 mt-0.5 font-medium">
                          Dosage: <strong className="text-slate-900">{med.dose}</strong> · Frequency: <strong className="text-slate-900">{med.frequency}</strong>
                        </p>
                      </div>
                    </div>

                    <span className="text-[11px] font-bold text-teal-900 px-3 py-1 bg-teal-500/15 border border-teal-500/25 rounded-full shrink-0 shadow-xs">
                      {med.days} day{med.days > 1 ? "s" : ""}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 italic p-3 bg-white/40 rounded-xl font-medium border border-white/60">
                No medications were prescribed during this consultation.
              </p>
            )}
          </div>

          {/* Section 5: Automated Delivery & Reminder Status Panel */}
          <div className="vitalis-glass-card rounded-2xl p-4 flex items-start gap-3 text-xs shadow-xs">
            <div className="w-8 h-8 rounded-xl bg-teal-500/15 text-teal-800 border border-teal-500/25 flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
              <span className="material-symbols-outlined text-[18px]">mark_email_read</span>
            </div>
            <div className="leading-relaxed">
              <h4 className="font-manrope font-bold text-slate-900">
                Patient Notification & Reminder Schedule Active
              </h4>
              <p className="text-slate-600 mt-0.5 font-medium">
                The post-visit summary was dispatched to {patient?.email || "the patient"}. Prescribed medication reminders are queued and distributed across waking hours (08:00 – 22:00).
              </p>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-200/60 bg-white/40 flex items-center justify-end shrink-0">
          <button
            onClick={onClose}
            className="inline-flex items-center gap-2 px-5 py-2.5 vitalis-btn-primary rounded-xl font-sans text-xs sm:text-sm font-bold shadow-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
          >
            <span>Close Summary Chart</span>
          </button>
        </div>
      </div>
    </div>
  );
}
