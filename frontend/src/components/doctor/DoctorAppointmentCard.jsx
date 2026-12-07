import { CLINIC_TIMEZONE_LABEL, formatClinicDate, formatClinicTime } from "../../utils/formatters";
import { getAiUrgencyInfo, isAiSummaryFallback, classifyAppointmentTemporal } from "../../utils/clinicalHelpers";

export default function DoctorAppointmentCard({
  appointment,
  onStartConsultation,
  onViewCompletedVisit,
  onReschedule,
  onCancel,
}) {
  const { id, patient, slotStart, slotEnd, status, urgency, preVisitSummary, symptomText, prescription, postVisitSummary } = appointment;

  const formattedDate = formatClinicDate(slotStart, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const formattedTime = formatClinicTime(slotStart);

  const endTimeStr = slotEnd ? formatClinicTime(slotEnd) : null;

  const patientInitials = patient?.name
    ? patient.name
        .split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "PT";

  const urgencyInfo = getAiUrgencyInfo(appointment);
  const isHighUrgency = urgencyInfo.isAssessed && urgencyInfo.urgency === "HIGH";

  const isCompleted = status === "COMPLETED";
  const isCancelled = status === "CANCELLED" || status === "CANCELLED_BY_LEAVE";
  const isBooked = status === "BOOKED";
  const temporalState = classifyAppointmentTemporal(appointment);
  const isOverdue = temporalState === "OVERDUE";
  const isOngoing = temporalState === "ONGOING";

  const medCount = Array.isArray(prescription) ? prescription.length : 0;

  return (
    <div
      className={`vitalis-glass-card rounded-2xl transition-all p-5 sm:p-6 shadow-sm ${
        isHighUrgency && isBooked
          ? "border-red-400/60 ring-2 ring-red-400/20 bg-gradient-to-br from-red-500/10 via-white/80 to-red-500/5"
          : isCancelled
          ? "border-slate-300/40 opacity-75 bg-white/40"
          : "vitalis-glass-card-hover"
      }`}
    >
      {/* Top row: Patient Info & Urgency / Status Badges */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
        {/* Left: Patient Avatar & Demographics */}
        <div className="flex items-start gap-3.5">
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center font-manrope font-bold text-sm shrink-0 border shadow-xs ${
              isCompleted
                ? "bg-emerald-500/15 text-emerald-900 border-emerald-500/25"
                : isHighUrgency
                ? "bg-red-500/20 text-red-950 border-red-500/30"
                : "bg-teal-500/15 text-teal-950 border-teal-500/25"
            }`}
          >
            {patientInitials}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-manrope font-bold text-base text-slate-900">
                {patient?.name || "Patient"}
              </h3>
              {isCancelled && (
                <span className="text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 bg-slate-200/70 text-slate-700 rounded-md border border-slate-300">
                  {status === "CANCELLED_BY_LEAVE" ? "Leave Cancelled" : "Cancelled"}
                </span>
              )}
              {isOverdue && (
                <span className="text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 bg-amber-500/15 text-amber-900 rounded-md border border-amber-500/25 flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">schedule</span>
                  Overdue · Awaiting Charting
                </span>
              )}
              {isOngoing && (
                <span className="text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 bg-sky-500/15 text-sky-900 rounded-md border border-sky-500/25 flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">play_circle</span>
                  Ongoing
                </span>
              )}
              {isCompleted && (
                <span className="text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 bg-emerald-500/15 text-emerald-900 rounded-md border border-emerald-500/25 flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">check_circle</span>
                  Completed
                </span>
              )}
            </div>
            <p className="font-sans text-xs text-slate-600 mt-0.5 font-medium">
              {patient?.email || "patient@clinic.test"}
            </p>
          </div>
        </div>

        {/* Right: Slot Date/Time & Urgency Pill */}
        <div className="flex flex-wrap items-center sm:flex-col sm:items-end gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-teal-900 bg-teal-500/15 px-3 py-1 rounded-xl border border-teal-500/25 shadow-xs">
            <span className="material-symbols-outlined text-[16px] text-teal-700">schedule</span>
            <span>
              {formattedDate} · {formattedTime} {endTimeStr ? `– ${endTimeStr}` : ""} ({CLINIC_TIMEZONE_LABEL})
            </span>
          </div>

          <span
            className={`inline-flex items-center gap-1 text-[11px] font-bold tracking-wide uppercase px-2.5 py-0.5 rounded-full border shadow-xs ${urgencyInfo.badgeClass}`}
            title={urgencyInfo.isAssessed
              ? "Urgency level assessed by AI pre-visit intake analysis from patient-submitted symptoms"
              : "AI assessment unavailable — clinician review required."}
          >
            {isHighUrgency && <span className="material-symbols-outlined text-[14px]">warning</span>}
            {urgencyInfo.isAssessed && urgencyInfo.urgency === "MEDIUM" && <span className="material-symbols-outlined text-[14px]">info</span>}
            {!urgencyInfo.isAssessed && <span className="material-symbols-outlined text-[14px]">pending</span>}
            <span>{urgencyInfo.shortLabel}</span>
          </span>
        </div>
      </div>

      {/* Clinical Context / Intake Summary Section */}
      {preVisitSummary && (() => {
        const isFallbackIntake = isAiSummaryFallback(preVisitSummary) || !urgencyInfo.isAssessed;
        return (
          <div className="mt-4 p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 text-xs shadow-xs">
            <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
              <div className="flex items-center gap-1.5 font-bold text-slate-900">
                <span className="material-symbols-outlined text-[18px] text-teal-700">
                  {isFallbackIntake ? "assignment" : "psychology"}
                </span>
                <span>
                  {isFallbackIntake ? "Standard Pre-Visit Intake (AI Unavailable)" : "AI Pre-Visit Triage Intake"}
                </span>
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-700 bg-white/80 px-2.5 py-0.5 rounded-full border border-slate-200 shadow-xs">
                {urgencyInfo.isAssessed ? `AI Urgency: ${urgencyInfo.urgency}` : "Clinician Review Required"}
              </span>
            </div>
            {preVisitSummary.chiefComplaint && (
              <p className="text-slate-700 font-medium">
                <strong className="text-slate-900">
                  {isFallbackIntake ? "Reported Symptoms:" : "Chief Complaint:"}
                </strong>{" "}
                {preVisitSummary.chiefComplaint}
              </p>
            )}

            {preVisitSummary.suggestedQuestions?.length > 0 && (
              <div className="mt-2.5 pt-2.5 border-t border-slate-200/60">
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                  {isFallbackIntake ? "Standard Intake Questions:" : "Suggested Screening Questions:"}
                </span>
                <ul className="list-disc list-inside space-y-0.5 text-slate-700 pl-1 font-medium">
                  {preVisitSummary.suggestedQuestions.map((q, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {q}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-2.5 pt-2 border-t border-slate-200/60 flex items-center gap-1.5 text-[11px] text-slate-500 font-medium">
              <span className="material-symbols-outlined text-[14px] text-teal-600 shrink-0">info</span>
              <span>
                {isFallbackIntake
                  ? "AI assessment unavailable — clinician review required. Attending physician determines priority and diagnosis."
                  : "AI intake assessment based on patient symptoms. Attending physician determines clinical diagnosis."}
              </span>
            </div>
          </div>
        );
      })()}

      {/* Raw Symptom text if no pre-visit summary or additional info */}
      {!preVisitSummary && symptomText && (
        <div className="mt-3 p-3.5 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 text-xs text-slate-700 font-medium shadow-xs">
          <strong className="text-slate-900">Reported Symptoms:</strong> {symptomText}
        </div>
      )}

      {/* Completed Summary Snippet */}
      {isCompleted && (
        <div className="mt-3.5 pt-3.5 border-t border-slate-200/60 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-3 text-slate-700 font-medium">
            {medCount > 0 && (
              <span className="inline-flex items-center gap-1 bg-teal-500/15 text-teal-900 px-2.5 py-0.5 rounded-full font-bold border border-teal-500/25">
                <span className="material-symbols-outlined text-[14px]">pill</span>
                {medCount} medication{medCount > 1 ? "s" : ""} prescribed
              </span>
            )}
            {postVisitSummary?.summary && (
              <span className="truncate max-w-xs text-slate-600">
                "{postVisitSummary.summary.slice(0, 60)}..."
              </span>
            )}
          </div>

          <button
            onClick={() => onViewCompletedVisit(appointment)}
            className="inline-flex items-center gap-1 text-xs font-bold text-teal-800 hover:text-teal-950 hover:underline"
          >
            <span>View Full Summary & Notes</span>
            <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
          </button>
        </div>
      )}

      {/* Action Footer for Booked Appointments */}
      {isBooked && (
        <div className="mt-4 pt-4 border-t border-slate-200/60 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => onStartConsultation(appointment)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 vitalis-btn-primary rounded-xl font-sans text-xs sm:text-sm font-bold shadow-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            >
              <span className="material-symbols-outlined text-[18px]">clinical_notes</span>
              <span>Conduct Consultation & Add Rx</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => onReschedule(appointment)}
              className="px-3.5 py-2 text-xs font-bold text-slate-700 vitalis-btn-secondary rounded-xl shadow-xs flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-[16px] text-teal-600">edit_calendar</span>
              <span>Reschedule</span>
            </button>
            <button
              onClick={() => onCancel(appointment)}
              className="px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-500/20 bg-red-500/10 rounded-xl transition-all border border-red-500/25 flex items-center gap-1 shadow-xs"
            >
              <span className="material-symbols-outlined text-[16px]">cancel</span>
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
