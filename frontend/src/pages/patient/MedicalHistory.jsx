import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { api, getUser } from "../../api";
import Header from "../../components/Header.jsx";
import MobileBottomNav from "../../components/MobileBottomNav.jsx";
import {
  CLINIC_TIMEZONE_LABEL,
  formatClinicDate,
  formatClinicTime,
  formatDoctorName,
} from "../../utils/formatters";
import { getAiUrgencyInfo, isAiSummaryFallback } from "../../utils/clinicalHelpers";

export default function PatientMedicalHistory() {
  const user = getUser();

  const [records, setRecords] = useState([]);
  const [summary, setSummary] = useState({
    totalVisits: 0,
    totalPrescriptions: 0,
    mostRecentVisitDate: null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [calendarConnected, setCalendarConnected] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSpecialty, setSelectedSpecialty] = useState("ALL");
  const [dateRange, setDateRange] = useState("ALL");

  // Selected visit for detailed read-only clinical record modal
  const [selectedRecord, setSelectedRecord] = useState(null);

  function loadMedicalHistory() {
    setLoading(true);
    setError("");

    let url = "/medical-history/patient/mine";
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.append("search", searchQuery.trim());
    if (selectedSpecialty !== "ALL") params.append("specialty", selectedSpecialty);

    if (dateRange !== "ALL") {
      const now = new Date();
      if (dateRange === "30D") {
        const past = new Date(now.getTime() - 30 * 86400000);
        params.append("startDate", past.toISOString().slice(0, 10));
      } else if (dateRange === "90D") {
        const past = new Date(now.getTime() - 90 * 86400000);
        params.append("startDate", past.toISOString().slice(0, 10));
      } else if (dateRange === "1Y") {
        const past = new Date(now.getTime() - 365 * 86400000);
        params.append("startDate", past.toISOString().slice(0, 10));
      }
    }

    const qs = params.toString();
    if (qs) url += `?${qs}`;

    api(url)
      .then((data) => {
        setRecords(Array.isArray(data?.records) ? data.records : []);
        setSummary(
          data?.summary || {
            totalVisits: 0,
            totalPrescriptions: 0,
            mostRecentVisitDate: null,
          }
        );
      })
      .catch((e) => setError(e.message || "Failed to load medical history"))
      .finally(() => setLoading(false));
  }

  function checkCalendarStatus() {
    api("/calendar/status")
      .then((data) => setCalendarConnected(Boolean(data.connected)))
      .catch(() => setCalendarConnected(false));
  }

  useEffect(() => {
    loadMedicalHistory();
    checkCalendarStatus();
  }, [selectedSpecialty, dateRange]);

  // Debounced search
  useEffect(() => {
    const timer = setTimeout(() => {
      loadMedicalHistory();
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  async function connectCalendar() {
    try {
      const data = await api("/calendar/oauth/url");
      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err) {
      setError(err.message || "Failed to initiate Google Calendar connection");
    }
  }

  // Extract unique specialties for the filter dropdown
  const specialties = Array.from(
    new Set(records.map((r) => r.doctor?.specialization).filter(Boolean))
  );

  const formattedRecentDate = summary.mostRecentVisitDate
    ? formatClinicDate(summary.mostRecentVisitDate, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "No visits yet";

  return (
    <div className="min-h-screen bg-transparent text-slate-800 antialiased flex flex-col font-sans">
      {/* Vitalis Patient Navigation Header */}
      <Header
        user={user}
        calendarConnected={calendarConnected}
        onConnectCalendar={connectCalendar}
        activeTab="history"
      />

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-10 pt-6 sm:pt-8 pb-24 md:pb-12">
        {/* Title Bar */}
        <div className="mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="font-manrope font-bold text-2xl sm:text-3xl text-slate-900 tracking-tight">
                Your Medical History
              </h1>
              <span className="text-xs font-bold text-teal-800 bg-teal-500/15 px-3 py-1 rounded-full border border-teal-500/25 shadow-xs">
                {summary.totalVisits} completed visits
              </span>
            </div>
            <p className="font-sans text-xs sm:text-sm text-slate-600 mt-1.5 max-w-2xl leading-relaxed font-medium">
              A permanent longitudinal clinical record of your completed consultations, physician examination notes, prescribed medication regimens, and discharge instructions.
            </p>
          </div>

          <div className="flex items-center gap-2.5 self-start sm:self-auto">
            <Link
              to="/patient/medications"
              className="inline-flex items-center gap-2 px-4 py-2.5 vitalis-btn-secondary text-teal-800 rounded-xl text-xs sm:text-sm font-semibold shadow-xs"
            >
              <span className="material-symbols-outlined text-[18px] text-teal-600">pill</span>
              <span>My Medications</span>
            </Link>
            <Link
              to="/patient/book"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 vitalis-btn-primary rounded-xl text-xs sm:text-sm font-semibold shadow-sm"
            >
              <span className="material-symbols-outlined text-[18px]">add</span>
              <span>Book Visit</span>
            </Link>
          </div>
        </div>

        {/* Global Error Banner */}
        {error && (
          <div className="mb-6 p-4 bg-red-500/15 text-red-800 rounded-2xl border border-red-500/25 text-sm flex items-center justify-between font-medium shadow-xs">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-red-600">error</span>
              <span>{error}</span>
            </div>
            <button
              onClick={() => setError("")}
              className="text-xs uppercase font-bold tracking-wider hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Summary Metrics Banner */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
          <div className="vitalis-glass-card rounded-2xl p-5 shadow-xs flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-teal-500/15 text-teal-800 border border-teal-500/25 flex items-center justify-center shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[24px]">history_edu</span>
            </div>
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Total Consultations
              </p>
              <p className="font-manrope font-extrabold text-2xl text-slate-900 mt-0.5">
                {summary.totalVisits}
              </p>
            </div>
          </div>

          <div className="vitalis-glass-card rounded-2xl p-5 shadow-xs flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-sky-500/15 text-sky-800 border border-sky-500/25 flex items-center justify-center shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[24px]">prescriptions</span>
            </div>
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Prescribed Medications
              </p>
              <p className="font-manrope font-extrabold text-2xl text-slate-900 mt-0.5">
                {summary.totalPrescriptions}
              </p>
            </div>
          </div>

          <div className="vitalis-glass-card rounded-2xl p-5 shadow-xs flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-800 border border-emerald-500/25 flex items-center justify-center shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[24px]">event_available</span>
            </div>
            <div>
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Most Recent Visit
              </p>
              <p className="font-manrope font-bold text-base text-slate-900 mt-1 truncate">
                {formattedRecentDate}
              </p>
            </div>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 mb-8 space-y-4 shadow-sm">
          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            {/* Search Input */}
            <div className="relative flex-1">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">
                search
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search history by doctor, symptoms, chief complaint, or medication..."
                className="w-full vitalis-glass-input rounded-xl pl-9 pr-8 py-2.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs"
                >
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              )}
            </div>

            {/* Dropdown Filters */}
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Specialty */}
              <select
                value={selectedSpecialty}
                onChange={(e) => setSelectedSpecialty(e.target.value)}
                className="vitalis-glass-input rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none shadow-xs"
              >
                <option value="ALL">All Specialties</option>
                {specialties.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              {/* Time Range */}
              <select
                value={dateRange}
                onChange={(e) => setDateRange(e.target.value)}
                className="vitalis-glass-input rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none shadow-xs"
              >
                <option value="ALL">All Time</option>
                <option value="30D">Past 30 Days</option>
                <option value="90D">Past 90 Days</option>
                <option value="1Y">Past Year</option>
              </select>

              {(searchQuery || selectedSpecialty !== "ALL" || dateRange !== "ALL") && (
                <button
                  onClick={() => {
                    setSearchQuery("");
                    setSelectedSpecialty("ALL");
                    setDateRange("ALL");
                  }}
                  className="text-xs font-bold text-teal-700 hover:underline px-2 py-1"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Clinical Timeline Section */}
        {loading ? (
          <div className="space-y-4 py-8">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-36 vitalis-glass-card rounded-2xl animate-pulse"></div>
            ))}
          </div>
        ) : records.length > 0 ? (
          <div className="relative pl-6 sm:pl-8 space-y-6 before:absolute before:left-3 sm:before:left-4 before:top-3 before:bottom-3 before:w-0.5 before:bg-teal-500/30">
            {records.map((record) => {
              const doctorName = formatDoctorName(record.doctor?.name || "Doctor");
              const spec = record.doctor?.specialization || "General Medicine";
              const formattedDate = formatClinicDate(record.slotStart);
              const formattedTime = `${formatClinicTime(record.slotStart)} (${CLINIC_TIMEZONE_LABEL})`;

              const urgencyInfo = getAiUrgencyInfo(record);

              const rxCount = record.prescription?.length || 0;

              return (
                <div key={record.id} className="relative group">
                  {/* Timeline Milestone Dot */}
                  <div className="absolute -left-6 sm:-left-8 top-5 w-6 h-6 rounded-full bg-white border-2 border-teal-600 text-teal-700 flex items-center justify-center shadow-sm transition-transform group-hover:scale-110">
                    <span className="material-symbols-outlined text-[14px]" style={{ fontVariationSettings: "'FILL' 1" }}>
                      check
                    </span>
                  </div>

                  {/* Visit Card */}
                  <div
                    onClick={() => setSelectedRecord(record)}
                    className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-5 sm:p-6 transition-all cursor-pointer space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/60">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-800 border border-teal-500/25 flex items-center justify-center font-extrabold text-sm shadow-xs">
                          {record.doctor?.name
                            ? record.doctor.name
                                .split(" ")
                                .map((n) => n[0])
                                .slice(0, 2)
                                .join("")
                                .toUpperCase()
                            : "DR"}
                        </div>
                        <div>
                          <h3 className="font-manrope font-bold text-base text-slate-900">
                            {doctorName}
                          </h3>
                          <p className="text-xs text-slate-600 font-medium">
                            {spec}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-700 bg-white/70 px-3 py-1 rounded-full border border-white/90 shadow-xs flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-[14px] text-teal-600">event</span>
                          <span>{formattedDate} · {formattedTime}</span>
                        </span>

                        <span className={`text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 rounded-full border shadow-xs ${urgencyInfo.badgeClass}`}>
                          {urgencyInfo.isAssessed ? urgencyInfo.shortLabel : urgencyInfo.shortLabel}
                        </span>

                        <span className="text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-800 border border-emerald-500/25 flex items-center gap-1 shadow-xs">
                          <span className="material-symbols-outlined text-[13px]">verified</span>
                          <span>Completed</span>
                        </span>
                      </div>
                    </div>

                    {/* Chief Complaint / Summary Preview */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div>
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">
                          Chief Complaint / Symptoms
                        </span>
                        <p className="text-slate-800 font-medium line-clamp-2 bg-white/50 backdrop-blur-md p-3 rounded-xl border border-white/80 shadow-xs">
                          {record.preVisitSummary?.chiefComplaint
                            ? record.preVisitSummary.chiefComplaint
                            : record.symptomText || "Routine consultation"}
                        </p>
                      </div>

                      <div>
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">
                          Post-Visit Summary Snippet
                        </span>
                        <p className="text-slate-700 font-medium line-clamp-2 bg-white/50 backdrop-blur-md p-3 rounded-xl border border-white/80 shadow-xs">
                          {record.postVisitSummary?.summary || record.clinicalNotes || "Consultation record saved."}
                        </p>
                      </div>
                    </div>

                    {/* Card Footer: Rx summary & Action */}
                    <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-xs border-t border-slate-200/40">
                      <div className="flex items-center gap-2">
                        {rxCount > 0 ? (
                          <span className="inline-flex items-center gap-1.5 font-bold text-teal-800 bg-teal-500/15 px-3 py-1 rounded-xl border border-teal-500/20 shadow-xs">
                            <span className="material-symbols-outlined text-[16px] text-teal-700">prescriptions</span>
                            <span>{rxCount} {rxCount === 1 ? "Medication Prescribed" : "Medications Prescribed"}</span>
                          </span>
                        ) : (
                          <span className="text-slate-500 text-[11px] italic font-medium">
                            No medications prescribed
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedRecord(record);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 group-hover:text-teal-900 group-hover:underline transition-colors"
                      >
                        <span>View Detailed Clinical Record</span>
                        <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="vitalis-glass-card rounded-3xl p-12 text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-teal-500/10 text-teal-700 border border-teal-500/20 mx-auto flex items-center justify-center shadow-xs">
              <span className="material-symbols-outlined text-[32px]">history_edu</span>
            </div>
            <h3 className="font-manrope font-bold text-base text-slate-900">
              {searchQuery || selectedSpecialty !== "ALL" || dateRange !== "ALL"
                ? "No matching clinical records found"
                : "No completed medical history yet"}
            </h3>
            <p className="font-sans text-xs text-slate-600 max-w-md mx-auto leading-relaxed font-medium">
              {searchQuery || selectedSpecialty !== "ALL" || dateRange !== "ALL"
                ? "Try adjusting your search criteria or clearing active filters."
                : "Once you attend and complete consultations with your healthcare providers, your complete medical records and prescription history will be stored here."}
            </p>
            {(searchQuery || selectedSpecialty !== "ALL" || dateRange !== "ALL") && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSelectedSpecialty("ALL");
                  setDateRange("ALL");
                }}
                className="text-xs font-bold text-teal-700 hover:underline pt-2"
              >
                Clear All Filters
              </button>
            )}
          </div>
        )}

        {/* Detailed Clinical Record Modal (Read-Only) */}
        {selectedRecord && (
          <div
            className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto animate-in fade-in duration-150"
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-title"
          >
            <div className="vitalis-glass-modal w-full max-w-3xl rounded-3xl shadow-2xl max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150 my-auto">
              {/* Modal Header */}
              <div className="px-6 py-5 border-b border-slate-200/60 flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-teal-500/15 text-teal-800 flex items-center justify-center shadow-xs">
                      <span className="material-symbols-outlined text-[20px]">medical_information</span>
                    </div>
                    <h2 id="record-title" className="font-manrope font-bold text-lg sm:text-xl text-slate-900">
                      Clinical Consultation Record
                    </h2>
                  </div>
                  <p className="font-sans text-xs text-slate-600 mt-1 font-medium">
                    Attending Physician: <span className="font-bold text-slate-900">{formatDoctorName(selectedRecord.doctor?.name || "Doctor")}</span> · {selectedRecord.doctor?.specialization}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedRecord(null)}
                  className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white/80 transition-colors"
                  aria-label="Close modal"
                >
                  <span className="material-symbols-outlined text-[20px]">close</span>
                </button>
              </div>

              {/* Modal Body */}
              <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs sm:text-sm">
                {/* 1. Patient & Visit Metadata */}
                <div className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 flex flex-wrap items-center justify-between gap-3 shadow-xs">
                  <div>
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Patient
                    </span>
                    <p className="font-bold text-slate-900">{selectedRecord.patient?.name || user?.name}</p>
                    <p className="text-[11px] text-slate-600">{selectedRecord.patient?.email || user?.email}</p>
                  </div>

                  <div>
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Date & Time
                    </span>
                    <p className="font-bold text-slate-900">
                      {formatClinicDate(selectedRecord.slotStart, {
                        weekday: "long",
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </p>
                    <p className="text-[11px] text-slate-600 font-medium">
                      {formatClinicTime(selectedRecord.slotStart)} ({CLINIC_TIMEZONE_LABEL})
                    </p>
                  </div>

                  <div>
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Record Status
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800 bg-emerald-500/15 px-2.5 py-0.5 rounded-full border border-emerald-500/25 mt-1 shadow-xs">
                      <span className="material-symbols-outlined text-[13px]">check_circle</span>
                      <span>COMPLETED</span>
                    </span>
                  </div>
                </div>

                {/* 2. Clinical Intake & AI Pre-Visit Assessment */}
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-teal-700 text-[18px]">assignment</span>
                    <h3 className="font-manrope font-bold text-xs sm:text-sm text-slate-900 uppercase tracking-wider">
                      Presenting Symptoms & Clinical Intake
                    </h3>
                  </div>

                  <div className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 space-y-3 shadow-xs">
                    <div>
                      <span className="text-[11px] font-bold text-slate-600 block mb-1">
                        Patient-Reported Symptoms:
                      </span>
                      <p className="text-slate-800 font-medium italic">
                        "{selectedRecord.symptomText || "No symptoms reported"}"
                      </p>
                    </div>

                    {selectedRecord.preVisitSummary?.chiefComplaint && (
                      <div>
                        <span className="text-[11px] font-bold text-slate-600 block mb-1">
                          {isAiSummaryFallback(selectedRecord.preVisitSummary)
                            ? "Standard Intake Summary (AI Unavailable):"
                            : "AI-Assessed Chief Complaint:"}
                        </span>
                        <p className="text-slate-900 font-semibold">
                          {selectedRecord.preVisitSummary.chiefComplaint}
                        </p>
                      </div>
                    )}

                    {selectedRecord.preVisitSummary?.suggestedQuestions?.length > 0 && (
                      <div className="pt-2 border-t border-slate-200/60">
                        <span className="text-[11px] font-bold text-slate-700 block mb-1">
                          {isAiSummaryFallback(selectedRecord.preVisitSummary)
                            ? "Standard Intake Questions:"
                            : "Intake Screening Points:"}
                        </span>
                        <ul className="list-disc list-inside space-y-1 text-slate-600 text-xs font-medium">
                          {selectedRecord.preVisitSummary.suggestedQuestions.map((q, idx) => (
                            <li key={idx}>{q}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="pt-2 border-t border-slate-200/60 text-[11px] text-teal-900 bg-teal-500/10 p-2.5 rounded-xl border border-teal-500/20 flex items-start gap-2 shadow-xs font-medium">
                      <span className="material-symbols-outlined text-[16px] text-teal-700 shrink-0">info</span>
                      <span>
                        {isAiSummaryFallback(selectedRecord.preVisitSummary) || !getAiUrgencyInfo(selectedRecord).isAssessed
                          ? "AI assessment was unavailable at booking; clinician assessment is authoritative."
                          : "AI-assisted intake only — not a clinical diagnosis. The doctor remains the authoritative medical decision-maker."}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 3. Attending Physician's Clinical Notes */}
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-teal-700 text-[18px]">stethoscope</span>
                    <h3 className="font-manrope font-bold text-xs sm:text-sm text-slate-900 uppercase tracking-wider">
                      Doctor's Examination & Clinical Notes
                    </h3>
                  </div>

                  <div className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 text-slate-800 leading-relaxed whitespace-pre-wrap shadow-xs font-medium">
                    {selectedRecord.clinicalNotes || (
                      <span className="text-slate-500 italic">No clinical notes recorded for this visit.</span>
                    )}
                  </div>
                </div>

                {/* 4. Prescribed Medication Regimen */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-teal-700 text-[18px]">prescriptions</span>
                      <h3 className="font-manrope font-bold text-xs sm:text-sm text-slate-900 uppercase tracking-wider">
                        Prescription & Medication Regimen
                      </h3>
                    </div>
                    <Link
                      to="/patient/medications"
                      className="text-xs font-bold text-teal-700 hover:text-teal-900 hover:underline flex items-center gap-1"
                    >
                      <span>View in My Medications</span>
                      <span className="material-symbols-outlined text-[14px]">open_in_new</span>
                    </Link>
                  </div>

                  {selectedRecord.prescription?.length > 0 ? (
                    <div className="space-y-2.5">
                      {selectedRecord.prescription.map((med, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 bg-white/60 backdrop-blur-md rounded-xl border border-white/90 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-xs"
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-xl bg-teal-500/15 text-teal-800 flex items-center justify-center font-bold text-xs">
                              {idx + 1}
                            </div>
                            <div>
                              <p className="font-manrope font-bold text-sm text-slate-900">
                                {med.drug}
                              </p>
                              <p className="text-xs text-slate-600 font-medium">
                                Dosage: <span className="font-bold text-slate-900">{med.dose}</span> · Frequency: <span className="font-bold text-slate-900">{med.frequency}</span>
                              </p>
                            </div>
                          </div>

                          <div className="text-right sm:self-center">
                            <span className="text-xs font-bold text-teal-800 bg-teal-500/15 px-3 py-1 rounded-lg border border-teal-500/25 shadow-xs">
                              Duration: {med.days} {med.days === 1 ? "day" : "days"}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 text-center text-xs text-slate-500 italic font-medium shadow-xs">
                      No prescription was issued for this consultation.
                    </div>
                  )}
                </div>

                {/* 5. Post-Visit Discharge Summary */}
                {selectedRecord.postVisitSummary && (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-teal-700 text-[18px]">summarize</span>
                      <h3 className="font-manrope font-bold text-xs sm:text-sm text-slate-900 uppercase tracking-wider">
                        {isAiSummaryFallback(selectedRecord.postVisitSummary)
                          ? "Standard Post-Visit Care Note (AI Summary Unavailable)"
                          : "Patient Post-Visit Summary & Instructions"}
                      </h3>
                    </div>

                    <div className="p-4 bg-sky-500/10 backdrop-blur-md rounded-2xl border border-sky-500/20 space-y-3 shadow-xs">
                      {selectedRecord.postVisitSummary.summary && (
                        <p className="text-sky-950 leading-relaxed font-sans font-medium">
                          {selectedRecord.postVisitSummary.summary}
                        </p>
                      )}

                      {selectedRecord.postVisitSummary.followUp && (
                        <div className="pt-2 border-t border-sky-500/20 text-xs text-sky-900 font-medium">
                          <span className="font-bold text-sky-950 block mb-0.5">Follow-Up Instructions:</span>
                          <p>{selectedRecord.postVisitSummary.followUp}</p>
                        </div>
                      )}

                      {selectedRecord.postVisitSummary.redFlags && (
                        <div className="pt-2 border-t border-sky-500/20 text-xs text-red-800 flex items-start gap-2 font-medium">
                          <span className="material-symbols-outlined text-[16px] text-red-600 shrink-0">warning</span>
                          <div>
                            <span className="font-bold text-red-950 block mb-0.5">When to Seek Immediate Care:</span>
                            <p>{selectedRecord.postVisitSummary.redFlags}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Modal Footer (Read-Only) */}
              <div className="px-6 py-4 border-t border-slate-200/60 flex items-center justify-between gap-4">
                <span className="text-[11px] text-slate-500 font-medium flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">lock</span>
                  <span>Authoritative Medical Record · Read-Only</span>
                </span>

                <button
                  type="button"
                  onClick={() => setSelectedRecord(null)}
                  className="px-5 py-2 vitalis-btn-secondary rounded-xl text-xs font-bold shadow-xs"
                >
                  Close Record
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav />
    </div>
  );
}
