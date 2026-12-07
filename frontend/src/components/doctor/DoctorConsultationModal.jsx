import { useState, useEffect } from "react";
import { CLINIC_TIMEZONE_LABEL, formatClinicDate, formatClinicTime } from "../../utils/formatters";
import { getAiUrgencyInfo, isAiSummaryFallback } from "../../utils/clinicalHelpers";

const FREQUENCY_OPTIONS = [
  { value: "once daily", label: "Once daily (09:00)" },
  { value: "twice daily", label: "Twice daily (08:00, 20:00)" },
  { value: "three times daily", label: "Three times daily (08:00, 14:00, 20:00)" },
  { value: "four times daily", label: "Four times daily (08:00, 12:00, 16:00, 20:00)" },
  { value: "every 8 hours", label: "Every 8 hours" },
  { value: "every 12 hours", label: "Every 12 hours" },
  { value: "once weekly", label: "Once weekly" },
];

export default function DoctorConsultationModal({
  appointment,
  submitting,
  error,
  onSubmit,
  onClose,
}) {
  const [clinicalNotes, setClinicalNotes] = useState("");
  const [prescription, setPrescription] = useState([
    { drug: "", dose: "", frequency: "once daily", days: 5 },
  ]);
  const [validationError, setValidationError] = useState("");

  // Lock body scroll and handle Escape key
  useEffect(() => {
    document.body.style.overflow = "hidden";
    function handleKeyDown(e) {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = "unset";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [submitting, onClose]);

  function updateMed(idx, field, value) {
    setValidationError("");
    const updated = [...prescription];
    updated[idx][field] = value;
    setPrescription(updated);
  }

  function addMedRow() {
    setValidationError("");
    setPrescription([
      ...prescription,
      { drug: "", dose: "", frequency: "once daily", days: 3 },
    ]);
  }

  function removeMedRow(idx) {
    setValidationError("");
    if (prescription.length === 1) {
      // Reset the single row
      setPrescription([{ drug: "", dose: "", frequency: "once daily", days: 3 }]);
    } else {
      setPrescription(prescription.filter((_, i) => i !== idx));
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    setValidationError("");

    // Validate prescription rows
    const cleanedPrescription = [];
    for (let i = 0; i < prescription.length; i++) {
      const p = prescription[i];
      const hasContent = p.drug.trim() || p.dose.trim();
      if (hasContent) {
        if (!p.drug.trim()) {
          setValidationError(`Please enter a drug name for item #${i + 1}`);
          return;
        }
        if (!p.dose.trim()) {
          setValidationError(`Please enter a dosage (e.g. 500mg) for ${p.drug || `item #${i + 1}`}`);
          return;
        }
        if (!p.days || Number(p.days) < 1) {
          setValidationError(`Please enter a valid duration (min 1 day) for ${p.drug}`);
          return;
        }
        cleanedPrescription.push({
          drug: p.drug.trim(),
          dose: p.dose.trim(),
          frequency: p.frequency,
          days: Number(p.days),
        });
      }
    }

    if (!clinicalNotes.trim() && cleanedPrescription.length === 0) {
      setValidationError("Please provide clinical observations or at least one prescription item before completing this consultation.");
      return;
    }

    onSubmit(appointment.id, {
      clinicalNotes: clinicalNotes.trim(),
      prescription: cleanedPrescription,
    });
  }

  if (!appointment || appointment.status !== "BOOKED") return null;

  const { patient, slotStart, slotEnd, urgency, preVisitSummary, symptomText } = appointment;
  const formattedTime = `${formatClinicTime(slotStart)} (${CLINIC_TIMEZONE_LABEL})`;
  const formattedDate = formatClinicDate(slotStart, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  const patientInitials = patient?.name
    ? patient.name
        .split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "PT";

  const urgencyInfo = getAiUrgencyInfo(appointment);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="vitalis-glass-modal rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="consultation-modal-title"
      >
        {/* Modal Top Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/60 flex items-center justify-between bg-white/40 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shrink-0">
              <span className="material-symbols-outlined text-[22px] text-teal-700">clinical_notes</span>
            </div>
            <div>
              <h2 id="consultation-modal-title" className="font-manrope font-bold text-base sm:text-lg text-slate-900 leading-tight">
                Clinical Consultation Desk
              </h2>
              <p className="font-sans text-xs text-slate-500 mt-0.5 font-medium">
                Session with <span className="font-bold text-slate-900">{patient?.name || "Patient"}</span> · {formattedDate}, {formattedTime}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white/60 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            aria-label="Close consultation modal"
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
                <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-extrabold text-xs shrink-0">
                  {patientInitials}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                      {patient?.name}
                    </span>
                    <span className="text-[10px] font-bold text-teal-900 px-2 py-0.5 bg-teal-500/15 rounded border border-teal-500/25 uppercase">
                      Patient
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-sans font-medium">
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
                  className={`inline-flex items-center gap-1 text-[11px] font-bold tracking-wide uppercase px-2.5 py-0.5 rounded-full border shadow-xs ${urgencyInfo.badgeClass}`}
                  title={urgencyInfo.fullLabel}
                >
                  {urgencyInfo.isAssessed && urgencyInfo.urgency === "HIGH" && <span className="material-symbols-outlined text-[14px]">warning</span>}
                  {urgencyInfo.isAssessed && urgencyInfo.urgency === "MEDIUM" && <span className="material-symbols-outlined text-[14px]">info</span>}
                  {!urgencyInfo.isAssessed && <span className="material-symbols-outlined text-[14px]">pending</span>}
                  <span>{urgencyInfo.shortLabel}</span>
                </span>
              </div>
            </div>

            {/* AI Pre-Visit Triage & Symptoms */}
            {preVisitSummary ? (() => {
              const isFallbackIntake = isAiSummaryFallback(preVisitSummary) || !urgencyInfo.isAssessed;
              return (
                <div className="mt-3.5 pt-1 space-y-2.5 text-xs">
                  {preVisitSummary.chiefComplaint && (
                    <div className="flex items-start gap-2 text-slate-800">
                      <span className="material-symbols-outlined text-[18px] text-teal-700 shrink-0 mt-0.5">
                        {isFallbackIntake ? "assignment" : "psychology"}
                      </span>
                      <div>
                        <span className="font-bold text-teal-900">
                          {isFallbackIntake ? "Reported Symptoms: " : "Chief Complaint: "}
                        </span>
                        <span className="font-semibold italic">"{preVisitSummary.chiefComplaint}"</span>
                      </div>
                    </div>
                  )}

                  {preVisitSummary.suggestedQuestions?.length > 0 && (
                    <div className="bg-white/50 backdrop-blur-md rounded-xl p-3 border border-white/80">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1.5">
                        {isFallbackIntake ? "Standard Intake Checklist:" : "AI Suggested Screening Checklist:"}
                      </span>
                      <ul className="list-disc list-inside space-y-1 text-slate-800 pl-1 font-medium">
                        {preVisitSummary.suggestedQuestions.map((q, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {q}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <p className="text-[11px] text-slate-500 flex items-center gap-1.5 pt-0.5 font-medium">
                    <span className="material-symbols-outlined text-[14px] text-teal-600 shrink-0">info</span>
                    <span>
                      {isFallbackIntake
                        ? "AI assessment unavailable — clinician review required. Attending physician determines clinical priority and care."
                        : "AI-assisted intake triage based on patient-submitted symptoms. Final diagnosis and care remain with attending physician."}
                    </span>
                  </p>
                </div>
              );
            })() : symptomText ? (
              <div className="mt-3 text-xs text-slate-700 bg-white/50 p-3 rounded-xl border border-white/80 font-medium">
                <strong className="text-slate-900">Reported Symptoms: </strong>
                <span>"{symptomText}"</span>
              </div>
            ) : null}
          </div>

          {/* Validation & Error Alert Banner */}
          {(validationError || error) && (
            <div className="p-4 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs flex items-center justify-between shadow-xs animate-in fade-in font-medium">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-red-600">error</span>
                <span className="font-bold">{validationError || error}</span>
              </div>
              <button
                type="button"
                onClick={() => setValidationError("")}
                className="text-[11px] uppercase font-bold hover:underline text-red-700"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Section 2: Clinical Notes Card */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-2 shadow-xs">
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-teal-700">
                  edit_note
                </span>
                <label htmlFor="clinical-notes-input" className="font-manrope font-bold text-xs sm:text-sm text-slate-900">
                  Clinical Notes & Diagnostic Findings
                </label>
              </div>
              <span className="text-[11px] text-slate-500 font-mono font-bold">
                {clinicalNotes.length} chars
              </span>
            </div>

            <textarea
              id="clinical-notes-input"
              className="w-full vitalis-glass-input rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 min-h-[90px] sm:min-h-[100px] resize-y transition-all outline-none leading-relaxed font-medium"
              placeholder="Record subjective symptoms, exam observations, diagnosis, and care instructions..."
              value={clinicalNotes}
              onChange={(e) => {
                setValidationError("");
                setClinicalNotes(e.target.value);
              }}
            />
            <p className="text-[11px] text-slate-500 flex items-center gap-1 font-medium">
              <span className="material-symbols-outlined text-[14px] text-teal-600">info</span>
              <span>Summarize examination, diagnosis, and patient advice. Gemini AI synthesizes this for patient discharge.</span>
            </p>
          </div>

          {/* Section 3: Prescriptions & Medication Schedule Card */}
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-teal-700">
                  medication
                </span>
                <div>
                  <h3 className="font-manrope font-bold text-xs sm:text-sm text-slate-900">
                    Prescriptions & Medication Schedule
                  </h3>
                  <p className="text-[11px] text-slate-600 font-medium">
                    Waking-hour doses automatically scheduled (08:00 – 22:00).
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={addMedRow}
                className="self-start sm:self-auto inline-flex items-center gap-1 text-xs font-bold text-teal-900 vitalis-btn-secondary px-3.5 py-1.5 rounded-xl transition-all shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              >
                <span className="material-symbols-outlined text-[16px] text-teal-700">add</span>
                <span>Add Medication</span>
              </button>
            </div>

            {/* Medication rows */}
            <div className="space-y-2.5 pt-1">
              {prescription.map((med, idx) => (
                <div
                  key={idx}
                  className="p-3 sm:p-3.5 bg-white/50 backdrop-blur-md rounded-xl border border-white/80 transition-all flex flex-col sm:flex-row sm:items-center gap-2.5 shadow-xs"
                >
                  {/* Row index indicator */}
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-900 bg-teal-500/15 border border-teal-500/25 px-2 py-1 rounded-md shrink-0 self-start sm:self-center">
                    Rx #{idx + 1}
                  </span>

                  {/* Drug name */}
                  <div className="flex-1">
                    <input
                      type="text"
                      className="w-full vitalis-glass-input rounded-lg px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 outline-none font-medium"
                      placeholder="Medication Name (e.g. Amoxicillin)"
                      value={med.drug}
                      onChange={(e) => updateMed(idx, "drug", e.target.value)}
                    />
                  </div>

                  {/* Dose */}
                  <div className="w-full sm:w-28">
                    <input
                      type="text"
                      className="w-full vitalis-glass-input rounded-lg px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 outline-none font-medium"
                      placeholder="Dose (e.g. 500mg)"
                      value={med.dose}
                      onChange={(e) => updateMed(idx, "dose", e.target.value)}
                    />
                  </div>

                  {/* Frequency */}
                  <div className="w-full sm:w-44">
                    <select
                      className="w-full vitalis-glass-input rounded-lg px-2.5 py-1.5 text-xs text-slate-900 outline-none cursor-pointer font-medium"
                      value={med.frequency}
                      onChange={(e) => updateMed(idx, "frequency", e.target.value)}
                    >
                      {FREQUENCY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Days Duration */}
                  <div className="w-full sm:w-24 flex items-center gap-1">
                    <input
                      type="number"
                      min="1"
                      max="90"
                      className="w-full vitalis-glass-input rounded-lg px-2 py-1.5 text-xs text-slate-900 outline-none font-medium"
                      placeholder="Days"
                      value={med.days}
                      onChange={(e) => updateMed(idx, "days", e.target.value)}
                    />
                    <span className="text-[11px] text-slate-600 font-bold shrink-0">days</span>
                  </div>

                  {/* Delete Button */}
                  <button
                    type="button"
                    onClick={() => removeMedRow(idx)}
                    className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-500/15 rounded-lg transition-colors shrink-0 self-end sm:self-center focus:outline-none focus:ring-2 focus:ring-red-500/40"
                    title="Remove this medication"
                    aria-label={`Remove medication #${idx + 1}`}
                  >
                    <span className="material-symbols-outlined text-[18px]">delete</span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Section 4: AI Patient-Summary Generation Info Panel */}
          <div className="bg-teal-500/10 rounded-2xl border border-teal-500/20 p-4 flex items-start gap-3 text-xs">
            <div className="w-8 h-8 rounded-xl bg-teal-500/15 text-teal-900 flex items-center justify-center shrink-0 mt-0.5">
              <span className="material-symbols-outlined text-[18px] text-teal-700">auto_awesome</span>
            </div>
            <div className="leading-relaxed">
              <h4 className="font-manrope font-bold text-slate-900">
                Automated Patient Care Summary & Email Delivery
              </h4>
              <p className="text-slate-600 mt-0.5 font-medium">
                Upon completing this visit, your clinical notes and prescriptions will be formulated into a clear, patient-friendly summary delivered via email. Medication reminders will be automatically scheduled to guide the patient.
              </p>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-200/60 bg-white/40 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 hover:bg-white/60 rounded-xl transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/30"
          >
            Cancel & Return to Queue
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting}
            className="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 vitalis-btn-primary disabled:opacity-50 rounded-xl font-sans text-xs sm:text-sm font-bold shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40"
          >
            {submitting ? (
              <>
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                <span>Generating Summary & Finalizing...</span>
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-[18px]">task_alt</span>
                <span>Complete Visit & Send Summary</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
