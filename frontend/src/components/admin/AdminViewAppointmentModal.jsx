import { useEffect } from "react";
import {
  CLINIC_TIMEZONE_LABEL,
  formatClinicDate,
  formatClinicTime,
  formatDoctorName,
  getDoctorInitials,
} from "../../utils/formatters";
import { getAiUrgencyInfo, isAiSummaryFallback } from "../../utils/clinicalHelpers";

export default function AdminViewAppointmentModal({ appointment, onClose }) {
  useEffect(() => {
    document.body.style.overflow = "hidden";
    function handleKeyDown(e) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = "unset";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  if (!appointment) return null;

  const {
    id,
    patient,
    doctor,
    slotStart,
    slotEnd,
    status,
    urgency,
    symptomText,
    preVisitSummary,
    postVisitSummary,
    clinicalNotes,
    prescription,
    createdAt,
    patientCalendarEventId,
    doctorCalendarEventId,
  } = appointment;

  const formattedDate = formatClinicDate(slotStart, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const formattedTime = `${formatClinicTime(slotStart)} (${CLINIC_TIMEZONE_LABEL})`;

  const patientInitials = patient?.name
    ? patient.name
        .split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "PT";

  const doctorName = formatDoctorName(doctor?.user?.name || "Doctor");
  const specialization = doctor?.specialization || "General Medicine";

  const urgencyInfo = getAiUrgencyInfo(appointment);

  const prescriptionsList = Array.isArray(prescription) ? prescription : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="vitalis-glass-modal rounded-3xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="view-appointment-modal-title"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/60 flex items-center justify-between bg-white/40 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[22px] text-teal-700">clinical_notes</span>
            </div>
            <div>
              <h2 id="view-appointment-modal-title" className="font-manrope font-bold text-base sm:text-lg text-slate-900 leading-tight">
                Clinical Visit Record
              </h2>
              <p className="font-sans text-xs text-slate-500 mt-0.5 font-medium">
                Appointment ID: <span className="font-mono text-slate-800 font-bold">{id}</span>
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white/60 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            aria-label="Close view modal"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Content Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1 font-medium">
          {/* Section 1: Patient & Doctor Context Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Patient Card */}
            <div className="vitalis-glass-card rounded-2xl p-4 flex items-center gap-3.5 shadow-xs">
              <div className="w-11 h-11 rounded-2xl bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-bold text-sm shrink-0 shadow-xs">
                {patientInitials}
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 block">
                  Patient
                </span>
                <h3 className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                  {patient?.name}
                </h3>
                <p className="text-xs text-slate-500 font-sans">{patient?.email}</p>
              </div>
            </div>

            {/* Doctor Card */}
            <div className="vitalis-glass-card rounded-2xl p-4 flex items-center gap-3.5 shadow-xs">
              <div className="w-11 h-11 rounded-2xl bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-bold text-sm shrink-0 shadow-xs">
                <span className="material-symbols-outlined text-[22px] text-teal-700">stethoscope</span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 block">
                  Practitioner
                </span>
                <h3 className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                  {doctorName}
                </h3>
                <p className="text-xs text-slate-500 font-sans">
                  {specialization} · {doctor?.user?.email}
                </p>
              </div>
            </div>
          </div>

          {/* Section 2: Session Schedule & Status Bar */}
          <div className="vitalis-glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-white/60 border border-white/80 text-teal-700 flex items-center justify-center shadow-xs">
                <span className="material-symbols-outlined text-[20px]">schedule</span>
              </div>
              <div>
                <p className="font-manrope font-bold text-sm text-slate-900">{formattedDate}</p>
                <p className="font-sans text-xs text-teal-800 font-bold">{formattedTime}</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-bold">Status:</span>
              <span className="px-3 py-1 bg-white/60 border border-white/80 font-bold text-xs rounded-xl uppercase tracking-wider text-slate-900 shadow-xs">
                {status}
              </span>
            </div>
          </div>

          {/* Section 3: Patient Intake & AI Pre-Visit Analysis */}
          <div className="vitalis-glass-card rounded-2xl p-5 space-y-4 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200/60">
              <h3 className="font-manrope font-bold text-sm sm:text-base text-slate-900 flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-teal-700">psychology</span>
                Patient Intake & Clinical Triage
              </h3>

              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border self-start sm:self-auto shadow-xs ${urgencyInfo.badgeClass}`}
              >
                <span className="material-symbols-outlined text-[14px]">
                  {urgencyInfo.isAssessed ? "bolt" : "pending"}
                </span>
                <span>{urgencyInfo.fullLabel}</span>
              </span>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <span className="font-bold text-slate-800 block mb-1">Submitted Symptoms:</span>
                <div className="p-3 bg-white/60 backdrop-blur-md rounded-xl border border-white/80 text-slate-800 leading-relaxed font-medium shadow-xs">
                  {symptomText || "No symptoms submitted prior to visit"}
                </div>
              </div>

              {preVisitSummary && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {preVisitSummary.chiefComplaint && (
                    <div className="p-3 bg-white/60 rounded-xl border border-white/80 shadow-xs">
                      <span className="font-bold text-teal-900 block mb-0.5">Chief Complaint:</span>
                      <p className="text-slate-800">{preVisitSummary.chiefComplaint}</p>
                    </div>
                  )}

                  {preVisitSummary.clinicalNotes && (
                    <div className="p-3 bg-white/60 rounded-xl border border-white/80 shadow-xs">
                      <span className="font-bold text-teal-900 block mb-0.5">Clinical Note Hint:</span>
                      <p className="text-slate-800">{preVisitSummary.clinicalNotes}</p>
                    </div>
                  )}
                </div>
              )}

              {(() => {
                const intakeQuestions = preVisitSummary?.suggestedQuestions || preVisitSummary?.questions;
                const isFallbackIntake = isAiSummaryFallback(preVisitSummary) || !urgencyInfo.isAssessed;
                return (
                  <>
                    {Array.isArray(intakeQuestions) && intakeQuestions.length > 0 && (
                      <div>
                        <span className="font-bold text-slate-800 block mb-1">
                          {isFallbackIntake ? "Standard Intake Questions (AI Unavailable):" : "Suggested Follow-Up Questions:"}
                        </span>
                        <ul className="list-disc list-inside space-y-1 text-slate-600 pl-1">
                          {intakeQuestions.map((q, idx) => (
                            <li key={idx}>{q}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <p className="text-[11px] text-slate-500 italic pt-1">
                      {isFallbackIntake
                        ? "AI assessment unavailable — clinician review required. Standard intake details were recorded from patient symptoms."
                        : "Note: AI pre-visit analysis is generated from patient-provided symptoms to assist clinical workflow and is not a medical diagnosis."}
                    </p>
                  </>
                );
              })()}
            </div>
          </div>

          {/* Section 4: Post-Visit Clinical Summary & Prescriptions (if available) */}
          {(clinicalNotes || postVisitSummary || prescriptionsList.length > 0) && (
            <div className="vitalis-glass-card rounded-2xl p-5 space-y-4 shadow-xs">
              <h3 className="font-manrope font-bold text-sm sm:text-base text-slate-900 flex items-center gap-2 pb-2 border-b border-slate-200/60">
                <span className="material-symbols-outlined text-[18px] text-teal-700">medical_information</span>
                Completed Consultation Chart & Prescriptions
              </h3>

              {clinicalNotes && (
                <div className="text-xs space-y-1">
                  <span className="font-bold text-slate-800 block">Doctor Clinical Notes:</span>
                  <div className="p-3.5 bg-white/60 rounded-xl border border-white/80 text-slate-800 whitespace-pre-wrap leading-relaxed shadow-xs">
                    {clinicalNotes}
                  </div>
                </div>
              )}

              {postVisitSummary && (
                <div className="text-xs space-y-1">
                  <span className="font-bold text-slate-800 block">
                    {isAiSummaryFallback(postVisitSummary)
                      ? "Patient Care Note (Standard Fallback — AI Summary Unavailable):"
                      : "Patient Visit Summary (AI-Generated):"}
                  </span>
                  <div className="p-3.5 bg-teal-500/10 rounded-xl border border-teal-500/20 text-slate-800 leading-relaxed shadow-xs font-medium">
                    {typeof postVisitSummary === "string" ? postVisitSummary : postVisitSummary.summary || JSON.stringify(postVisitSummary)}
                  </div>
                </div>
              )}

              {prescriptionsList.length > 0 && (
                <div className="space-y-2 text-xs">
                  <span className="font-bold text-slate-800 block">Prescribed Medications:</span>
                  <div className="space-y-2">
                    {prescriptionsList.map((med, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl bg-white/60 border border-white/80 flex items-center justify-between gap-3 shadow-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-teal-500/15 text-teal-900 flex items-center justify-center">
                            <span className="material-symbols-outlined text-[16px] text-teal-700">medication</span>
                          </div>
                          <div>
                            <span className="font-manrope font-bold text-sm text-slate-900 block">
                              {med.drug}
                            </span>
                            <span className="text-xs text-slate-500 font-sans">
                              {med.dose} · {med.frequency}
                            </span>
                          </div>
                        </div>

                        <span className="px-2.5 py-1 bg-white/80 rounded-lg text-xs font-bold text-slate-700 border border-white">
                          {med.days} days
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-200/60 bg-white/40 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 vitalis-btn-secondary rounded-xl text-xs sm:text-sm font-bold text-slate-800 transition-all shadow-xs"
          >
            Close Record
          </button>
        </div>
      </div>
    </div>
  );
}
