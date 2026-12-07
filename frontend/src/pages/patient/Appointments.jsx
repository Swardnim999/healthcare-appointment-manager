import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, getUser } from "../../api";
import Header from "../../components/Header.jsx";
import MobileBottomNav from "../../components/MobileBottomNav.jsx";
import RescheduleModal from "../../components/RescheduleModal.jsx";
import CancelAppointmentModal from "../../components/CancelAppointmentModal.jsx";
import {
  CLINIC_TIMEZONE_LABEL,
  formatClinicDate,
  formatClinicTime,
  formatDoctorName,
  getClinicDateKey,
  syncClinicTimezone,
} from "../../utils/formatters";
import {
  getAiUrgencyInfo,
  isAiSummaryFallback,
  classifyAppointmentTemporal,
  splitBookedAppointments,
  formatIntegrationSummary,
} from "../../utils/clinicalHelpers";

export default function PatientAppointments() {
  const navigate = useNavigate();
  const user = getUser();

  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [calendarConnected, setCalendarConnected] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Modals state
  const [reschedulingAppt, setReschedulingAppt] = useState(null);
  const [cancellingAppt, setCancellingAppt] = useState(null);
  const [viewingSummaryAppt, setViewingSummaryAppt] = useState(null);

  // Reschedule slots state
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [availableSlots, setAvailableSlots] = useState([]);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const [rescheduleError, setRescheduleError] = useState("");
  const [rescheduleSuccess, setRescheduleSuccess] = useState("");

  // Cancel state
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");

  function loadAppointments() {
    setLoading(true);
    setError("");
    api("/appointments/patient/mine")
      .then((data) => {
        setAppointments(Array.isArray(data) ? data : []);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }

  function checkCalendarStatus() {
    api("/calendar/status")
      .then((data) => setCalendarConnected(Boolean(data.connected)))
      .catch(() => setCalendarConnected(false));
  }

  useEffect(() => {
    loadAppointments();
    checkCalendarStatus();
  }, []);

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

  function startCancel(appt) {
    setCancellingAppt(appt);
    setCancelError("");
  }

  async function confirmCancel() {
    if (!cancellingAppt) return;
    setCancelling(true);
    setCancelError("");
    try {
      await api(`/appointments/${cancellingAppt.id}/cancel`, { method: "POST" });
      setAppointments((prev) => prev.filter((a) => a.id !== cancellingAppt.id));
      setCancellingAppt(null);
      loadAppointments();
    } catch (err) {
      setCancelError(err.message || "Failed to cancel appointment");
    } finally {
      setCancelling(false);
    }
  }

  function startReschedule(appt) {
    setReschedulingAppt(appt);
    setRescheduleError("");
    setRescheduleSuccess("");
    setSelectedSlot("");
    const defaultDate = getClinicDateKey(appt.slotStart);
    setRescheduleDate(defaultDate);
    fetchSlotsForDate(appt.doctorId, defaultDate);
  }

  async function fetchSlotsForDate(doctorId, date) {
    if (!date || !doctorId) return;
    setLoadingSlots(true);
    setRescheduleError("");
    setSelectedSlot("");
    try {
      const data = await api(`/doctors/${doctorId}/slots?date=${date}`);
      syncClinicTimezone(data?.clinicTimezone);
      if (!data.available) {
        setAvailableSlots([]);
        setRescheduleError(data.reason || "Doctor unavailable on this date");
      } else {
        setAvailableSlots(data.slots || []);
      }
    } catch (err) {
      setAvailableSlots([]);
      setRescheduleError(err.message);
    } finally {
      setLoadingSlots(false);
    }
  }

  async function confirmReschedule() {
    if (!selectedSlot || !reschedulingAppt) return;
    setRescheduling(true);
    setRescheduleError("");
    try {
      const res = await api(`/appointments/${reschedulingAppt.id}/reschedule`, {
        method: "POST",
        body: { newSlotStart: selectedSlot },
      });
      setRescheduleSuccess(formatIntegrationSummary(res?.integrations, "patient").buildToast("Appointment rescheduled"));
      setTimeout(() => {
        setReschedulingAppt(null);
        loadAppointments();
      }, 1000);
    } catch (err) {
      setRescheduleError(err.message);
    } finally {
      setRescheduling(false);
    }
  }

  const { activeUpcoming, overdue } = splitBookedAppointments(appointments);

  // Filter appointments
  const filteredAppointments = appointments.filter((appt) => {
    const temporal = classifyAppointmentTemporal(appt);
    if (statusFilter === "UPCOMING" && temporal !== "UPCOMING" && temporal !== "ONGOING") {
      return false;
    } else if (statusFilter === "OVERDUE" && temporal !== "OVERDUE") {
      return false;
    } else if (statusFilter !== "ALL" && statusFilter !== "UPCOMING" && statusFilter !== "OVERDUE" && appt.status !== statusFilter) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const docName = (appt.doctor?.user?.name || "").toLowerCase();
      const spec = (appt.doctor?.specialization || "").toLowerCase();
      const symptoms = (appt.symptomText || "").toLowerCase();
      return docName.includes(q) || spec.includes(q) || symptoms.includes(q);
    }
    return true;
  });

  return (
    <div className="min-h-screen bg-transparent text-slate-800 antialiased flex flex-col font-sans">
      {/* Vitalis Patient Navigation Header */}
      <Header
        user={user}
        calendarConnected={calendarConnected}
        onConnectCalendar={connectCalendar}
        activeTab="appointments"
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-10 pt-6 sm:pt-8 pb-24 md:pb-12">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="font-manrope font-bold text-2xl sm:text-3xl text-slate-900 tracking-tight">
                My Appointments
              </h1>
              <span className="text-xs font-bold text-teal-800 bg-teal-500/15 px-3 py-1 rounded-full border border-teal-500/25 shadow-xs">
                {appointments.length} total
              </span>
            </div>
            <p className="font-sans text-xs sm:text-sm text-slate-600 mt-1.5 font-medium">
              Manage your upcoming clinical visits, review past consultation charts, or reschedule.
            </p>
          </div>

          <Link
            to="/patient/book"
            className="inline-flex items-center gap-2 px-5 py-2.5 vitalis-btn-primary rounded-xl font-sans text-xs sm:text-sm font-semibold shadow-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40 self-start sm:self-auto"
          >
            <span className="material-symbols-outlined text-[18px]">add_circle</span>
            <span>Book New Appointment</span>
          </Link>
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

        {/* Filter and Search Bar */}
        <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 mb-6 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            {/* Status Pills */}
            <div className="flex items-center gap-1.5 p-1 bg-white/60 backdrop-blur-md rounded-xl overflow-x-auto border border-white/80">
              {[
                { key: "ALL", label: `All (${appointments.length})` },
                { key: "UPCOMING", label: `Upcoming (${activeUpcoming.length})` },
                { key: "OVERDUE", label: `Overdue (${overdue.length})` },
                { key: "COMPLETED", label: `Completed (${appointments.filter((a) => a.status === "COMPLETED").length})` },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                    statusFilter === tab.key
                      ? "bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 text-white shadow-xs font-bold"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative w-full sm:w-72">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">
                search
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by doctor or symptoms..."
                className="w-full vitalis-glass-input rounded-xl pl-9 pr-8 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium"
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
          </div>
        </div>

        {/* Appointments List */}
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-36 vitalis-glass-card rounded-2xl animate-pulse"></div>
            ))}
          </div>
        ) : filteredAppointments.length > 0 ? (
          <div className="space-y-4">
            {filteredAppointments.map((appt) => {
              const formattedDate = formatClinicDate(appt.slotStart, {
                weekday: "long",
                month: "long",
                day: "numeric",
                year: "numeric",
              });
              const formattedTime = `${formatClinicTime(appt.slotStart)} (${CLINIC_TIMEZONE_LABEL})`;
              const doctorName = formatDoctorName(appt.doctor?.user?.name || "Doctor");
              const isUpcoming = appt.status === "BOOKED";
              const isCompleted = appt.status === "COMPLETED";
              const temporalState = classifyAppointmentTemporal(appt);
              const isOverdue = temporalState === "OVERDUE";
              const isOngoing = temporalState === "ONGOING";

              const urgencyInfo = getAiUrgencyInfo(appt);

              return (
                <div
                  key={appt.id}
                  className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-5 sm:p-6 transition-all space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    {/* Left: Doctor & Schedule Details */}
                    <div className="flex items-start gap-4">
                      <div className="w-12 h-12 rounded-2xl bg-teal-500/15 text-teal-800 border border-teal-500/25 flex items-center justify-center flex-shrink-0 shadow-xs">
                        <span className="material-symbols-outlined text-[24px]">stethoscope</span>
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
                            {doctorName}
                          </h3>
                          <span className="text-[11px] font-bold text-teal-800 bg-teal-500/15 px-2.5 py-0.5 rounded-md border border-teal-500/20 uppercase tracking-wider shadow-xs">
                            {appt.doctor?.specialization || "General Medicine"}
                          </span>
                        </div>

                        <div className="flex items-center gap-4 mt-2 text-xs text-slate-600 flex-wrap">
                          <span className="flex items-center gap-1 font-semibold text-slate-800">
                            <span className="material-symbols-outlined text-[16px] text-teal-600">calendar_month</span>
                            {formattedDate}
                          </span>
                          <span className="flex items-center gap-1 font-semibold text-sky-700">
                            <span className="material-symbols-outlined text-[16px]">schedule</span>
                            {formattedTime}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Right: Status Pill & AI Urgency Badge */}
                    <div className="flex items-center sm:flex-col sm:items-end gap-2 self-start">
                      <span
                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border shadow-xs ${
                          isOverdue
                            ? "bg-amber-500/15 text-amber-900 border-amber-500/25"
                            : isUpcoming
                            ? "bg-teal-500/15 text-teal-900 border-teal-500/25"
                            : isCompleted
                            ? "bg-emerald-500/15 text-emerald-800 border-emerald-500/25"
                            : "bg-slate-200/80 text-slate-700 border-slate-300"
                        }`}
                      >
                        <span className="w-2 h-2 rounded-full bg-current"></span>
                        {isOverdue ? "Past / Overdue" : isOngoing ? "Ongoing" : appt.status}
                      </span>

                      {isUpcoming && (
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold border shadow-xs ${urgencyInfo.badgeClass}`}
                          title={urgencyInfo.isAssessed
                            ? "Based on submitted symptoms. AI-assisted assessment, not a diagnosis."
                            : "AI assessment unavailable — clinician review required."}
                        >
                          <span className="material-symbols-outlined text-[13px]">
                            {urgencyInfo.isAssessed ? "bolt" : "pending"}
                          </span>
                          <span>{urgencyInfo.shortLabel}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Symptom Summary Preview */}
                  {appt.symptomText && (
                    <div className="p-3 bg-white/50 backdrop-blur-md rounded-xl border border-white/80 text-xs text-slate-700 leading-relaxed shadow-xs">
                      <span className="font-bold text-slate-900 block mb-0.5">Submitted Symptoms:</span>
                      {appt.symptomText}
                    </div>
                  )}

                  {/* Actions Bar */}
                  <div className="flex items-center justify-between pt-3 border-t border-slate-200/60 gap-3 flex-wrap">
                    <div className="text-xs text-slate-500 font-mono font-medium">
                      ID: {appt.id.slice(0, 8)}...
                    </div>

                    <div className="flex items-center gap-2">
                      {isUpcoming && (
                        <>
                          <button
                            type="button"
                            onClick={() => startReschedule(appt)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 vitalis-btn-secondary rounded-xl text-xs font-semibold shadow-xs"
                          >
                            <span className="material-symbols-outlined text-[16px] text-teal-600">edit_calendar</span>
                            <span>Reschedule</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => startCancel(appt)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white/70 hover:bg-red-50/80 text-slate-700 hover:text-red-700 border border-white/90 hover:border-red-200 rounded-xl text-xs font-semibold transition-all shadow-xs backdrop-blur-md"
                          >
                            <span className="material-symbols-outlined text-[16px] text-red-500">cancel</span>
                            <span>Cancel</span>
                          </button>
                        </>
                      )}

                      {isCompleted && (
                        <button
                          type="button"
                          onClick={() => setViewingSummaryAppt(appt)}
                          className="inline-flex items-center gap-1.5 px-4 py-1.5 vitalis-btn-secondary text-teal-800 rounded-xl text-xs font-semibold shadow-xs"
                        >
                          <span className="material-symbols-outlined text-[16px] text-teal-600">clinical_notes</span>
                          <span>View Visit Record & Prescriptions</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="vitalis-glass-card rounded-3xl p-12 text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-teal-500/10 text-teal-700 border border-teal-500/20 mx-auto flex items-center justify-center shadow-xs">
              <span className="material-symbols-outlined text-[32px]">calendar_today</span>
            </div>
            <h3 className="font-manrope font-bold text-base text-slate-900">
              No appointments found
            </h3>
            <p className="font-sans text-xs text-slate-600 max-w-sm mx-auto font-medium">
              {searchQuery || statusFilter !== "ALL"
                ? "Try clearing your search query or switching filters."
                : "You don't have any appointments scheduled yet. Book your first consultation today."}
            </p>
            {searchQuery || statusFilter !== "ALL" ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setStatusFilter("ALL");
                }}
                className="text-xs font-bold text-teal-700 hover:underline"
              >
                Clear All Filters
              </button>
            ) : (
              <Link
                to="/patient/book"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 vitalis-btn-primary rounded-xl text-xs font-semibold shadow-sm"
              >
                <span className="material-symbols-outlined text-[16px]">add</span>
                <span>Book Appointment</span>
              </Link>
            )}
          </div>
        )}
      </main>

      {/* Mobile Navigation */}
      <MobileBottomNav />

      {/* Reschedule Modal */}
      {reschedulingAppt && (
        <RescheduleModal
          appointment={reschedulingAppt}
          rescheduleDate={rescheduleDate}
          onDateChange={(newDate) => {
            setRescheduleDate(newDate);
            fetchSlotsForDate(reschedulingAppt.doctorId, newDate);
          }}
          availableSlots={availableSlots}
          selectedSlot={selectedSlot}
          onSelectSlot={setSelectedSlot}
          onConfirm={confirmReschedule}
          onClose={() => setReschedulingAppt(null)}
          loadingSlots={loadingSlots}
          rescheduling={rescheduling}
          error={rescheduleError}
          success={rescheduleSuccess}
        />
      )}

      {/* Cancel Modal */}
      {cancellingAppt && (
        <CancelAppointmentModal
          appointment={cancellingAppt}
          onConfirm={confirmCancel}
          onClose={() => setCancellingAppt(null)}
          cancelling={cancelling}
          error={cancelError}
        />
      )}

      {/* Completed Visit Summary Modal */}
      {viewingSummaryAppt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-md animate-in fade-in duration-200"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewingSummaryAppt(null);
          }}
        >
          <div
            className="vitalis-glass-modal rounded-3xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
            role="dialog"
            aria-modal="true"
            aria-labelledby="patient-visit-summary-title"
          >
            {/* Header */}
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200/60 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-800 flex items-center justify-center border border-teal-500/25 shadow-xs">
                  <span className="material-symbols-outlined text-[22px]">medical_information</span>
                </div>
                <div>
                  <h2 id="patient-visit-summary-title" className="font-manrope font-bold text-base sm:text-lg text-slate-900 leading-tight">
                    Clinical Visit Summary
                  </h2>
                  <p className="font-sans text-xs text-slate-600 mt-0.5 font-medium">
                    Consultation with {formatDoctorName(viewingSummaryAppt.doctor?.user?.name)}
                  </p>
                </div>
              </div>

              <button
                onClick={() => setViewingSummaryAppt(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-white/80 rounded-xl transition-colors"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {/* Body */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
              {/* Doctor Visit Notes */}
              <div className="bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 p-4 space-y-2 shadow-xs">
                <span className="text-xs font-bold uppercase tracking-wider text-teal-800 block">
                  {isAiSummaryFallback(viewingSummaryAppt.postVisitSummary)
                    ? "Standard Visit Care Note (AI Summary Unavailable)"
                    : "AI-Assisted Patient Summary"}
                </span>
                <p className="text-xs sm:text-sm text-slate-800 leading-relaxed font-medium">
                  {viewingSummaryAppt.postVisitSummary?.summary || "Your doctor completed your visit."}
                </p>
              </div>

              {/* Prescriptions */}
              {Array.isArray(viewingSummaryAppt.prescription) && viewingSummaryAppt.prescription.length > 0 && (
                <div className="bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 p-4 space-y-3 shadow-xs">
                  <span className="text-xs font-bold uppercase tracking-wider text-teal-800 block">
                    Prescribed Medications ({viewingSummaryAppt.prescription.length})
                  </span>
                  <div className="space-y-2">
                    {viewingSummaryAppt.prescription.map((rx, idx) => (
                      <div
                        key={idx}
                        className="p-3 bg-white/70 rounded-xl border border-white/90 flex items-center justify-between gap-3 text-xs shadow-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-teal-500/15 text-teal-800 flex items-center justify-center shadow-xs">
                            <span className="material-symbols-outlined text-[16px]">pill</span>
                          </div>
                          <div>
                            <span className="font-manrope font-bold text-sm text-slate-900 block">
                              {rx.drug}
                            </span>
                            <span className="text-slate-600 font-medium">
                              {rx.dose} • {rx.frequency}
                            </span>
                          </div>
                        </div>
                        <span className="px-2.5 py-1 bg-white/90 rounded-lg font-bold text-slate-800 border border-slate-200/60 shadow-xs">
                          {rx.days} days
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 sm:px-6 py-4 border-t border-slate-200/60 flex justify-end">
              <button
                type="button"
                onClick={() => setViewingSummaryAppt(null)}
                className="px-5 py-2 vitalis-btn-secondary rounded-xl text-xs sm:text-sm font-semibold shadow-xs"
              >
                Close Record
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
