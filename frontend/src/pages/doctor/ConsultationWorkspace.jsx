import { useEffect, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { api, getUser } from "../../api";
import {
  CLINIC_TIMEZONE_LABEL,
  formatClinicDate,
  formatClinicTime,
  formatDoctorName,
} from "../../utils/formatters";
import { getAiUrgencyInfo, isAiSummaryFallback, formatIntegrationSummary } from "../../utils/clinicalHelpers";
import DoctorHeader from "../../components/doctor/DoctorHeader.jsx";

const FREQUENCY_OPTIONS = [
  { value: "once daily", label: "Once daily (09:00)" },
  { value: "twice daily", label: "Twice daily (08:00, 20:00)" },
  { value: "three times daily", label: "Three times daily (08:00, 14:00, 20:00)" },
  { value: "four times daily", label: "Four times daily (08:00, 12:00, 16:00, 20:00)" },
  { value: "every 8 hours", label: "Every 8 hours" },
  { value: "every 12 hours", label: "Every 12 hours" },
  { value: "once weekly", label: "Once weekly" },
];

export default function ConsultationWorkspace() {
  const { appointmentId } = useParams();
  const navigate = useNavigate();
  const user = getUser();
  const doctorName = formatDoctorName(user?.name || "Doctor");

  const [appointment, setAppointment] = useState(null);
  const [doctorProfile, setDoctorProfile] = useState(null);
  const [calendarConnected, setCalendarConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [successToast, setSuccessToast] = useState("");

  // Form State
  const [clinicalNotes, setClinicalNotes] = useState("");
  const [prescription, setPrescription] = useState([
    { drug: "", dose: "", frequency: "once daily", days: 5 },
  ]);
  const [savingDraft, setSavingDraft] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [validationError, setValidationError] = useState("");

  // Patient History State
  const [patientHistory, setPatientHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [expandedHistoryId, setExpandedHistoryId] = useState(null);

  function triggerToast(msg) {
    setSuccessToast(msg);
    setTimeout(() => setSuccessToast(""), 4000);
  }

  async function loadAppointmentData() {
    setLoading(true);
    setError("");
    try {
      const [apptData, profileData, calData] = await Promise.all([
        api(`/appointments/${appointmentId}`),
        api("/doctors/me"),
        api("/calendar/status"),
      ]);

      setAppointment(apptData);
      setDoctorProfile(profileData);
      setCalendarConnected(Boolean(calData?.connected));

      // Populate draft values if available
      setClinicalNotes(apptData.clinicalNotes || "");
      if (Array.isArray(apptData.prescription) && apptData.prescription.length > 0) {
        setPrescription(apptData.prescription);
      } else {
        setPrescription([{ drug: "", dose: "", frequency: "once daily", days: 5 }]);
      }

      // Fetch Patient's previous completed medical history
      if (apptData.patient?.id) {
        setLoadingHistory(true);
        try {
          const histData = await api(`/medical-history/patient/${apptData.patient.id}`);
          const previous = (histData?.records || []).filter((r) => r.id !== appointmentId);
          setPatientHistory(previous);
        } catch {
          setPatientHistory([]);
        } finally {
          setLoadingHistory(false);
        }
      }
    } catch (err) {
      setError(err.message || "Failed to load appointment details");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAppointmentData();
  }, [appointmentId]);

  // Prescription Handlers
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
      setPrescription([{ drug: "", dose: "", frequency: "once daily", days: 3 }]);
    } else {
      setPrescription(prescription.filter((_, i) => i !== idx));
    }
  }

  function validatePrescriptionRows() {
    const cleaned = [];
    for (let i = 0; i < prescription.length; i++) {
      const p = prescription[i];
      const hasContent = p.drug.trim() || p.dose.trim();
      if (hasContent) {
        if (!p.drug.trim()) {
          setValidationError(`Please enter a drug name for item #${i + 1}`);
          return null;
        }
        if (!p.dose.trim()) {
          setValidationError(`Please enter a dosage (e.g. 500mg) for ${p.drug || `item #${i + 1}`}`);
          return null;
        }
        if (!p.days || Number(p.days) < 1) {
          setValidationError(`Please enter a valid duration (min 1 day) for ${p.drug}`);
          return null;
        }
        cleaned.push({
          drug: p.drug.trim(),
          dose: p.dose.trim(),
          frequency: p.frequency || "once daily",
          days: Number(p.days),
        });
      }
    }
    return cleaned;
  }

  // Action: Save Draft
  async function handleSaveDraft() {
    if (!appointment || appointment.status !== "BOOKED") return;
    setValidationError("");
    setError("");
    setSavingDraft(true);

    const cleanedPrescription = [];
    for (const p of prescription) {
      if (p.drug.trim() || p.dose.trim()) {
        cleanedPrescription.push({
          drug: p.drug.trim(),
          dose: p.dose.trim(),
          frequency: p.frequency || "once daily",
          days: Number(p.days) || 1,
        });
      }
    }

    try {
      const res = await api(`/appointments/${appointment.id}/draft`, {
        method: "PATCH",
        body: {
          clinicalNotes: clinicalNotes.trim(),
          prescription: cleanedPrescription,
        },
      });
      if (res.appointment) {
        setAppointment(res.appointment);
      }
      triggerToast("Consultation notes & prescription draft saved successfully.");
    } catch (err) {
      setError(err.message || "Failed to save draft.");
    } finally {
      setSavingDraft(false);
    }
  }

  // Action: Complete Consultation
  async function handleCompleteConsultation(e) {
    e.preventDefault();
    if (!appointment || appointment.status !== "BOOKED") return;
    setValidationError("");
    setError("");

    const cleanedPrescription = validatePrescriptionRows();
    if (cleanedPrescription === null) return; // Validation error was set

    if (!clinicalNotes.trim() && cleanedPrescription.length === 0) {
      setValidationError("Please provide clinical examination findings or at least one prescribed medication before completing the consultation.");
      return;
    }

    setCompleting(true);
    try {
      const res = await api(`/appointments/${appointment.id}/complete`, {
        method: "POST",
        body: {
          clinicalNotes: clinicalNotes.trim(),
          prescription: cleanedPrescription,
        },
      });

      setAppointment(res);
      const summaryLabel = res?.postVisitSummary?._aiFailed
        ? "Consultation completed with standard discharge care note"
        : "Consultation completed with AI discharge summary";
      triggerToast(formatIntegrationSummary(res?.integrations, "patient").buildToast(summaryLabel));
    } catch (err) {
      setError(err.message || "Failed to complete consultation.");
    } finally {
      setCompleting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-transparent text-slate-800 flex flex-col font-sans">
        <DoctorHeader user={user} doctorProfile={doctorProfile} calendarConnected={calendarConnected} />
        <div className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-12 flex flex-col items-center justify-center space-y-4">
          <div className="w-10 h-10 border-3 border-teal-600/30 border-t-teal-600 rounded-full animate-spin" />
          <p className="text-sm font-medium text-slate-600">Loading clinical workspace...</p>
        </div>
      </div>
    );
  }

  if (error && !appointment) {
    return (
      <div className="min-h-screen bg-transparent text-slate-800 flex flex-col font-sans">
        <DoctorHeader user={user} doctorProfile={doctorProfile} calendarConnected={calendarConnected} />
        <div className="flex-1 max-w-2xl w-full mx-auto px-4 sm:px-6 py-16 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-red-500/15 text-red-700 border border-red-500/25 flex items-center justify-center mx-auto shadow-xs">
            <span className="material-symbols-outlined text-[32px]">error</span>
          </div>
          <h2 className="font-manrope font-bold text-xl text-slate-900">Unable to Load Consultation</h2>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto font-medium">{error}</p>
          <div className="pt-2">
            <button
              onClick={() => navigate("/doctor")}
              className="inline-flex items-center gap-2 px-4 py-2 vitalis-btn-primary rounded-xl text-xs font-semibold shadow-sm"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              <span>Return to Doctor Portal</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { patient, slotStart, slotEnd, status, urgency, preVisitSummary, symptomText, postVisitSummary } = appointment;
  const isBooked = status === "BOOKED";
  const isCompleted = status === "COMPLETED";
  const isCancelled = status === "CANCELLED" || status === "CANCELLED_BY_LEAVE";

  const formattedDate = formatClinicDate(slotStart, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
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

  return (
    <div className="min-h-screen bg-transparent text-slate-800 antialiased flex flex-col font-sans">
      {/* Vitalis Doctor Header */}
      <DoctorHeader
        user={user}
        doctorProfile={doctorProfile}
        calendarConnected={calendarConnected}
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-20 space-y-6">
        {/* Navigation Breadcrumb & Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200/60">
          <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
            <Link to="/doctor" className="hover:text-teal-800 transition-colors flex items-center gap-1 font-bold">
              <span className="material-symbols-outlined text-[16px] text-teal-600">arrow_back</span>
              <span>Doctor Portal</span>
            </Link>
            <span>/</span>
            <span className="text-slate-900 font-bold">Consultation Workspace</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={loadAppointmentData}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs text-teal-900 vitalis-btn-secondary rounded-xl shadow-xs font-bold"
            >
              <span className="material-symbols-outlined text-[15px] text-teal-700">refresh</span>
              <span>Refresh</span>
            </button>
            <Link
              to="/doctor"
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 bg-white/50 rounded-xl transition-all font-medium border border-white/80"
            >
              <span>Back to Queue</span>
            </Link>
          </div>
        </div>

        {/* Global Success Toast */}
        {successToast && (
          <div className="p-4 bg-emerald-500/15 text-emerald-900 rounded-2xl border border-emerald-500/25 text-xs sm:text-sm flex items-center justify-between shadow-xs animate-in fade-in slide-in-from-top-2 font-medium">
            <div className="flex items-center gap-2.5">
              <span className="material-symbols-outlined text-[20px] text-emerald-700">check_circle</span>
              <span className="font-bold">{successToast}</span>
            </div>
            <button
              onClick={() => setSuccessToast("")}
              className="text-xs uppercase font-bold text-emerald-800 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Global Error Banner */}
        {error && (
          <div className="p-4 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs sm:text-sm flex items-center justify-between shadow-xs font-medium">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-red-600">error</span>
              <span className="font-bold">{error}</span>
            </div>
            <button
              onClick={() => setError("")}
              className="text-xs uppercase font-bold text-red-700 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Top Patient & Session Overview Banner */}
        <div className="vitalis-glass-card rounded-3xl p-5 sm:p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200/60">
            {/* Patient Details */}
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-extrabold text-base shrink-0 shadow-xs">
                {patientInitials}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="font-manrope font-bold text-lg sm:text-xl text-slate-900">
                    {patient?.name}
                  </h1>
                  <span className="text-[10px] font-bold text-teal-900 uppercase px-2.5 py-0.5 bg-teal-500/15 rounded-md border border-teal-500/25">
                    Patient
                  </span>
                </div>
                <p className="font-sans text-xs text-slate-600 mt-0.5 font-medium">
                  {patient?.email || "patient@clinic.test"}
                </p>
              </div>
            </div>

            {/* Appointment Time & Status Badge */}
            <div className="flex flex-wrap items-center sm:flex-col sm:items-end gap-2">
              <div className="flex items-center gap-1.5 text-xs text-teal-900 bg-teal-500/15 px-3 py-1.5 rounded-xl border border-teal-500/25 font-bold shadow-xs">
                <span className="material-symbols-outlined text-[16px] text-teal-700">calendar_month</span>
                <span>{formattedDate} · {formattedTime} {endTimeStr ? `– ${endTimeStr}` : ""} ({CLINIC_TIMEZONE_LABEL})</span>
              </div>

              <div className="flex items-center gap-2">
                {isBooked && (
                  <span className="text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 bg-sky-500/15 text-sky-900 rounded-full border border-sky-500/25 flex items-center gap-1 shadow-xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-600 animate-pulse" />
                    Status: BOOKED
                  </span>
                )}
                {isCompleted && (
                  <span className="text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 bg-emerald-500/15 text-emerald-900 rounded-full border border-emerald-500/25 flex items-center gap-1 shadow-xs">
                    <span className="material-symbols-outlined text-[14px]">check_circle</span>
                    Status: COMPLETED
                  </span>
                )}
                {isCancelled && (
                  <span className="text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 bg-slate-200/70 text-slate-700 rounded-full border border-slate-300 shadow-xs">
                    Status: {status === "CANCELLED_BY_LEAVE" ? "LEAVE CANCELLED" : "CANCELLED"}
                  </span>
                )}

                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-bold tracking-wide uppercase px-2.5 py-0.5 rounded-full border shadow-xs ${urgencyInfo.badgeClass}`}
                  title={urgencyInfo.isAssessed
                    ? "Urgency level assessed by AI pre-visit intake"
                    : "AI assessment unavailable — clinician review required."}
                >
                  {urgencyInfo.isAssessed && urgencyInfo.urgency === "HIGH" && <span className="material-symbols-outlined text-[14px]">warning</span>}
                  {urgencyInfo.isAssessed && urgencyInfo.urgency === "MEDIUM" && <span className="material-symbols-outlined text-[14px]">info</span>}
                  {!urgencyInfo.isAssessed && <span className="material-symbols-outlined text-[14px]">pending</span>}
                  <span>{urgencyInfo.fullLabel}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Section: Chief Complaint & Patient Reported Symptoms */}
          <div className="mt-4 pt-1 space-y-3">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">
                Chief Complaint / Patient Symptoms
              </span>
              <div className="p-3.5 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 text-xs sm:text-sm text-slate-800 shadow-xs">
                {preVisitSummary?.chiefComplaint ? (
                  <span className="font-semibold italic">"{preVisitSummary.chiefComplaint}"</span>
                ) : symptomText ? (
                  <span className="font-semibold italic">"{symptomText}"</span>
                ) : (
                  <span className="text-slate-500 italic font-medium">No symptoms reported by patient during booking.</span>
                )}
              </div>
            </div>

            {/* Pre-Visit Triage Intake Box */}
            {preVisitSummary && (() => {
              const isFallbackIntake = isAiSummaryFallback(preVisitSummary) || !urgencyInfo.isAssessed;
              return (
                <div className="p-4 bg-teal-500/10 rounded-2xl border border-teal-500/20 space-y-2.5 text-xs shadow-xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 font-bold text-teal-950">
                      <span className="material-symbols-outlined text-[18px] text-teal-700">
                        {isFallbackIntake ? "assignment" : "psychology"}
                      </span>
                      <span>
                        {isFallbackIntake ? "Standard Pre-Visit Intake (AI Unavailable)" : "AI Pre-Visit Intake Summary"}
                      </span>
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-teal-950 bg-teal-500/15 px-2.5 py-0.5 rounded-full border border-teal-500/25 shadow-xs">
                      {urgencyInfo.isAssessed ? `Urgency: ${urgencyInfo.urgency}` : "Clinician Review Required"}
                    </span>
                  </div>

                  {preVisitSummary.suggestedQuestions?.length > 0 && (
                    <div className="pt-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-teal-950 block mb-1.5">
                        {isFallbackIntake ? "Standard Intake Questions:" : "Suggested Clinical Discussion Questions:"}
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

                  <div className="pt-2 border-t border-teal-500/20 flex items-center gap-1.5 text-[11px] text-slate-600 font-medium">
                    <span className="material-symbols-outlined text-[14px] text-teal-600 shrink-0">info</span>
                    <span>
                      {isFallbackIntake
                        ? "AI assessment unavailable — clinician review required. The doctor determines clinical priority and care."
                        : "AI-assisted intake only — not a diagnosis. The doctor remains responsible for clinical assessment."}
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* Patient Longitudinal Medical History Panel */}
            <div className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-teal-700 text-[20px]">
                    history_edu
                  </span>
                  <div>
                    <h4 className="font-manrope font-bold text-xs sm:text-sm text-slate-900">
                      Patient Medical History & Previous Visits
                    </h4>
                    <p className="text-[11px] text-slate-500 font-medium">
                      {loadingHistory
                        ? "Loading clinical record..."
                        : `${patientHistory.length} previous completed ${patientHistory.length === 1 ? "visit" : "visits"}`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setHistoryOpen(!historyOpen)}
                  className="px-3 py-1.5 text-xs font-bold text-teal-900 vitalis-btn-secondary rounded-xl shadow-xs transition-colors flex items-center gap-1"
                >
                  <span>{historyOpen ? "Hide History" : "Show History"}</span>
                  <span className="material-symbols-outlined text-[16px]">
                    {historyOpen ? "expand_less" : "expand_more"}
                  </span>
                </button>
              </div>

              {historyOpen && (
                <div className="pt-2 border-t border-slate-200/60 space-y-3">
                  {loadingHistory ? (
                    <div className="py-4 text-center text-xs text-slate-500 animate-pulse font-medium">
                      Loading patient records...
                    </div>
                  ) : patientHistory.length > 0 ? (
                    <div className="space-y-2.5">
                      {patientHistory.map((hist) => {
                        const isExpanded = expandedHistoryId === hist.id;
                        const visitDate = formatClinicDate(hist.slotStart, {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        });

                        return (
                          <div
                            key={hist.id}
                            className="vitalis-glass-card rounded-xl p-3.5 space-y-2 transition-all shadow-xs"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="material-symbols-outlined text-emerald-600 text-[16px]">
                                  check_circle
                                </span>
                                <span className="font-bold text-xs text-slate-900">
                                  {visitDate}
                                </span>
                                <span className="text-slate-400 text-xs">·</span>
                                <span className="text-xs text-slate-600 font-medium">
                                  {formatDoctorName(hist.doctor?.name || "Doctor")} ({hist.doctor?.specialization || "General Medicine"})
                                </span>
                              </div>

                              <div className="flex items-center gap-2">
                                {hist.prescription?.length > 0 && (
                                  <span className="text-[10px] font-bold text-teal-900 bg-teal-500/15 px-2 py-0.5 rounded border border-teal-500/25">
                                    {hist.prescription.length} Rx
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setExpandedHistoryId(isExpanded ? null : hist.id)}
                                  className="text-xs font-bold text-teal-800 hover:underline flex items-center gap-0.5"
                                >
                                  <span>{isExpanded ? "Collapse" : "View Record"}</span>
                                  <span className="material-symbols-outlined text-[14px]">
                                    {isExpanded ? "expand_less" : "expand_more"}
                                  </span>
                                </button>
                              </div>
                            </div>

                            {/* Brief Chief Complaint */}
                            <p className="text-xs text-slate-600 line-clamp-1 italic font-medium">
                              "{hist.preVisitSummary?.chiefComplaint || hist.symptomText || "Routine visit"}"
                            </p>

                            {/* Expanded Record Details */}
                            {isExpanded && (
                              <div className="pt-3 mt-2 border-t border-slate-200/60 space-y-3 text-xs animate-in fade-in duration-100 bg-white/60 p-3.5 rounded-xl">
                                <div>
                                  <span className="font-bold text-[11px] uppercase tracking-wider text-slate-600 block mb-0.5">
                                    Clinical Examination Notes:
                                  </span>
                                  <p className="text-slate-900 whitespace-pre-wrap leading-relaxed font-medium">
                                    {hist.clinicalNotes || "No notes recorded."}
                                  </p>
                                </div>

                                {hist.prescription?.length > 0 && (
                                  <div>
                                    <span className="font-bold text-[11px] uppercase tracking-wider text-slate-600 block mb-1">
                                      Prescribed Medications:
                                    </span>
                                    <ul className="space-y-1">
                                      {hist.prescription.map((rx, idx) => (
                                        <li key={idx} className="flex items-center gap-2 text-slate-900 font-medium">
                                          <span className="font-bold text-teal-800">• {rx.drug}</span>
                                          <span>{rx.dose}</span>
                                          <span className="text-slate-500">({rx.frequency}, {rx.days}d)</span>
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                {hist.postVisitSummary?.summary && (
                                  <div>
                                    <span className="font-bold text-[11px] uppercase tracking-wider text-slate-600 block mb-0.5">
                                      Discharge Summary:
                                    </span>
                                    <p className="text-slate-600 leading-relaxed font-medium">
                                      {hist.postVisitSummary.summary}
                                    </p>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-2 text-center text-xs text-slate-500 italic font-medium">
                      No previous completed visits recorded for this patient.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Read-Only Banner for Non-Booked Appointments */}
        {!isBooked && (
          <div className="p-4 bg-white/60 border border-white/80 rounded-2xl flex items-center justify-between text-xs sm:text-sm text-slate-700 shadow-xs">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-slate-500">lock</span>
              <span>
                This appointment is in <strong>{status}</strong> status and is read-only.
              </span>
            </div>
            {isCompleted && (
              <span className="text-xs font-bold text-emerald-900 bg-emerald-500/15 px-3 py-1 rounded-full border border-emerald-500/25">
                Official Clinical Record
              </span>
            )}
          </div>
        )}

        {/* Validation Error Alert */}
        {validationError && (
          <div className="p-4 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs flex items-center justify-between shadow-xs animate-in fade-in font-medium">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-red-600">error</span>
              <span className="font-bold">{validationError}</span>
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

        {/* Section: Clinical Notes */}
        <div className="vitalis-glass-card rounded-3xl p-5 sm:p-6 space-y-2.5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-teal-700">edit_note</span>
              <h2 className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                Clinical Notes
              </h2>
            </div>
            <span className="text-[11px] text-slate-500 font-mono font-bold">
              {clinicalNotes.length} characters
            </span>
          </div>

          <textarea
            value={clinicalNotes}
            disabled={!isBooked || completing || savingDraft}
            onChange={(e) => {
              setValidationError("");
              setClinicalNotes(e.target.value);
            }}
            placeholder="Record examination findings, assessment, and clinical notes..."
            className="w-full vitalis-glass-input rounded-2xl p-4 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 min-h-[140px] resize-y transition-all outline-none leading-relaxed disabled:opacity-60 disabled:cursor-not-allowed font-medium"
          />
          <p className="text-[11px] text-slate-500 flex items-center gap-1 font-medium">
            <span className="material-symbols-outlined text-[14px] text-teal-600">info</span>
            <span>Record your professional diagnostic assessment, vital signs, physical exam findings, and clinical advice.</span>
          </p>
        </div>

        {/* Section: Prescriptions (Authoritative Clinical Source) */}
        <div className="vitalis-glass-card rounded-3xl p-5 sm:p-6 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-teal-700">medication</span>
              <div>
                <h2 className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                  Prescription
                </h2>
                <p className="text-[11px] text-slate-600 font-medium">
                  Authoritative medication regimen. Automated waking-hour reminders (08:00 – 22:00) will be scheduled upon completion.
                </p>
              </div>
            </div>

            {isBooked && (
              <button
                type="button"
                onClick={addMedRow}
                disabled={completing || savingDraft}
                className="self-start sm:self-auto inline-flex items-center gap-1.5 text-xs font-bold text-teal-900 vitalis-btn-secondary px-4 py-2 rounded-xl transition-all shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-500/30 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[16px] text-teal-700">add</span>
                <span>Add Medication</span>
              </button>
            )}
          </div>

          {/* Medication Rows */}
          <div className="space-y-3 pt-1">
            {prescription.map((med, idx) => (
              <div
                key={idx}
                className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 transition-all flex flex-col sm:flex-row sm:items-center gap-3 shadow-xs"
              >
                {/* Index badge */}
                <span className="text-[10px] font-bold uppercase tracking-wider text-teal-900 bg-teal-500/15 border border-teal-500/25 px-2.5 py-1 rounded-md shrink-0 self-start sm:self-center">
                  Rx #{idx + 1}
                </span>

                {/* Drug Name */}
                <div className="flex-1">
                  <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1 sm:hidden">
                    Drug Name
                  </label>
                  <input
                    type="text"
                    disabled={!isBooked || completing || savingDraft}
                    className="w-full vitalis-glass-input rounded-xl px-3.5 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none disabled:opacity-60 font-medium"
                    placeholder="Drug Name (e.g. Amoxicillin)"
                    value={med.drug}
                    onChange={(e) => updateMed(idx, "drug", e.target.value)}
                  />
                </div>

                {/* Dose */}
                <div className="w-full sm:w-32">
                  <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1 sm:hidden">
                    Dose
                  </label>
                  <input
                    type="text"
                    disabled={!isBooked || completing || savingDraft}
                    className="w-full vitalis-glass-input rounded-xl px-3.5 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none disabled:opacity-60 font-medium"
                    placeholder="Dose (e.g. 500mg)"
                    value={med.dose}
                    onChange={(e) => updateMed(idx, "dose", e.target.value)}
                  />
                </div>

                {/* Frequency */}
                <div className="w-full sm:w-48">
                  <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1 sm:hidden">
                    Frequency
                  </label>
                  <select
                    disabled={!isBooked || completing || savingDraft}
                    className="w-full vitalis-glass-input rounded-xl px-3 py-2 text-xs sm:text-sm text-slate-900 outline-none cursor-pointer disabled:opacity-60 font-medium"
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

                {/* Duration */}
                <div className="w-full sm:w-28 flex items-center gap-1.5">
                  <div className="flex-1">
                    <label className="block text-[10px] font-bold text-slate-600 uppercase tracking-wider mb-1 sm:hidden">
                      Days
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="90"
                      disabled={!isBooked || completing || savingDraft}
                      className="w-full vitalis-glass-input rounded-xl px-3 py-2 text-xs sm:text-sm text-slate-900 outline-none disabled:opacity-60 font-medium"
                      placeholder="Days"
                      value={med.days}
                      onChange={(e) => updateMed(idx, "days", e.target.value)}
                    />
                  </div>
                  <span className="text-xs text-slate-600 font-bold shrink-0 self-end sm:self-center pb-2 sm:pb-0">days</span>
                </div>

                {/* Delete button */}
                {isBooked && (
                  <button
                    type="button"
                    onClick={() => removeMedRow(idx)}
                    disabled={completing || savingDraft}
                    className="p-2 text-slate-400 hover:text-red-700 hover:bg-red-500/15 rounded-xl transition-colors shrink-0 self-end sm:self-center disabled:opacity-50"
                    title="Remove this medication"
                    aria-label={`Remove medication #${idx + 1}`}
                  >
                    <span className="material-symbols-outlined text-[18px]">delete</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Section: Completed Post-Visit Summary (Visible when COMPLETED) */}
        {isCompleted && postVisitSummary && (
          <div className="vitalis-glass-card rounded-3xl p-5 sm:p-6 space-y-3 shadow-sm">
            <div className="flex items-center gap-2 text-teal-950">
              <span className="material-symbols-outlined text-[22px] text-teal-700">
                {isAiSummaryFallback(postVisitSummary) ? "description" : "auto_awesome"}
              </span>
              <h2 className="font-manrope font-bold text-base text-slate-900">
                {isAiSummaryFallback(postVisitSummary)
                  ? "Standard Post-Visit Care Note (AI Summary Unavailable)"
                  : "AI Post-Visit Summary & Patient Discharge Note"}
              </h2>
            </div>

            <div className="p-4 bg-teal-500/10 rounded-2xl border border-teal-500/20 text-xs sm:text-sm text-slate-900 leading-relaxed font-medium">
              <p>{postVisitSummary.summary}</p>
            </div>

            {postVisitSummary.careInstructions && (
              <div className="p-3.5 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 text-xs text-slate-700 font-medium">
                <strong className="block text-slate-900 mb-1">Care & Lifestyle Guidance:</strong>
                <span>{postVisitSummary.careInstructions}</span>
              </div>
            )}
          </div>
        )}

        {/* Consultation Action Bar */}
        {isBooked && (
          <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
            <button
              type="button"
              onClick={() => navigate("/doctor")}
              disabled={completing || savingDraft}
              className="px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 hover:bg-white/60 rounded-xl transition-colors disabled:opacity-50"
            >
              Cancel & Return to Queue
            </button>

            <div className="flex items-center gap-3">
              {/* Save Draft Button */}
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={completing || savingDraft}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 vitalis-btn-secondary text-slate-800 rounded-xl text-xs sm:text-sm font-bold shadow-xs disabled:opacity-50"
              >
                {savingDraft ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-slate-400 border-t-slate-800 rounded-full animate-spin" />
                    <span>Saving Draft...</span>
                  </>
                ) : (
                  <>
                    <span className="material-symbols-outlined text-[17px] text-teal-700">save</span>
                    <span>Save Draft</span>
                  </>
                )}
              </button>

              {/* Complete Consultation Button */}
              <button
                type="button"
                onClick={handleCompleteConsultation}
                disabled={completing || savingDraft}
                className="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 vitalis-btn-primary disabled:opacity-50 rounded-xl font-sans text-xs sm:text-sm font-bold shadow-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40 disabled:cursor-not-allowed"
              >
                {completing ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Finalizing & Generating Summary...</span>
                  </>
                ) : (
                  <>
                    <span className="material-symbols-outlined text-[18px]">task_alt</span>
                    <span>Complete Consultation</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
