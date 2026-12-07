import { useEffect, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { api, getUser } from "../../api";
import {
  formatClinicDate,
  formatDoctorName,
  getClinicDateKey,
  getClinicTodayDateStr,
  syncClinicTimezone,
} from "../../utils/formatters";
import {
  getAiUrgencyInfo,
  classifyAppointmentTemporal,
  splitBookedAppointments,
  formatIntegrationSummary,
} from "../../utils/clinicalHelpers";
import DoctorHeader from "../../components/doctor/DoctorHeader.jsx";
import DoctorMetricsBar from "../../components/doctor/DoctorMetricsBar.jsx";
import DoctorAppointmentCard from "../../components/doctor/DoctorAppointmentCard.jsx";
import DoctorConsultationModal from "../../components/doctor/DoctorConsultationModal.jsx";
import DoctorCompletedVisitModal from "../../components/doctor/DoctorCompletedVisitModal.jsx";
import DoctorRescheduleModal from "../../components/doctor/DoctorRescheduleModal.jsx";
import DoctorCancelModal from "../../components/doctor/DoctorCancelModal.jsx";
import DoctorScheduleCard from "../../components/doctor/DoctorScheduleCard.jsx";
import DoctorEditScheduleModal from "../../components/doctor/DoctorEditScheduleModal.jsx";

export default function DoctorDashboard() {
  const [searchParams] = useSearchParams();
  const urlTab = searchParams.get("tab");
  const navigate = useNavigate();

  const user = getUser();
  const doctorName = formatDoctorName(user?.name || "Doctor");

  const [appointments, setAppointments] = useState([]);
  const [doctorProfile, setDoctorProfile] = useState(null);
  const [calendarConnected, setCalendarConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [successToast, setSuccessToast] = useState("");

  // Filters and Tabs: "queue" | "today" | "overdue" | "completed" | "cancelled"
  const [activeTab, setActiveTab] = useState(
    urlTab === "completed" || urlTab === "today" || urlTab === "overdue" || urlTab === "cancelled"
      ? urlTab
      : "queue"
  );

  useEffect(() => {
    if (urlTab === "completed" || urlTab === "today" || urlTab === "overdue" || urlTab === "cancelled") {
      setActiveTab(urlTab);
    } else if (!urlTab) {
      setActiveTab("queue");
    }
  }, [urlTab]);
  const [searchQuery, setSearchQuery] = useState("");
  const [urgencyFilter, setUrgencyFilter] = useState("ALL"); // "ALL" | "HIGH" | "MEDIUM" | "LOW"

  // Consultation Modal State
  const [consultingAppt, setConsultingAppt] = useState(null);
  const [submittingVisit, setSubmittingVisit] = useState(false);
  const [consultationError, setConsultationError] = useState("");

  // Completed Visit Inspection Modal State
  const [completedViewAppt, setCompletedViewAppt] = useState(null);

  // Reschedule Modal State
  const [reschedulingAppt, setReschedulingAppt] = useState(null);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [availableSlots, setAvailableSlots] = useState([]);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [rescheduleError, setRescheduleError] = useState("");
  const [rescheduleSuccess, setRescheduleSuccess] = useState("");
  const [rescheduling, setRescheduling] = useState(false);

  // Cancel Modal State
  const [cancellingAppt, setCancellingAppt] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");

  // Edit Schedule Modal State
  const [editingSchedule, setEditingSchedule] = useState(false);

  function handleScheduleSaved(updatedProfile) {
    if (updatedProfile) {
      setDoctorProfile(updatedProfile);
    }
    loadData();
    if (updatedProfile?.warning) {
      triggerToast(updatedProfile.warning);
    } else {
      triggerToast("Practice schedule and consultation slot duration updated successfully!");
    }
  }

  function loadData() {
    setLoading(true);
    setError("");
    Promise.allSettled([
      api("/appointments/doctor/mine"),
      api("/doctors/me"),
      api("/calendar/status"),
    ])
      .then(([apptsRes, profileRes, calRes]) => {
        if (apptsRes.status === "fulfilled") {
          setAppointments(Array.isArray(apptsRes.value) ? apptsRes.value : []);
        } else {
          setError(apptsRes.reason?.message || "Failed to load appointments");
        }

        if (profileRes.status === "fulfilled") {
          setDoctorProfile(profileRes.value);
        }

        if (calRes.status === "fulfilled") {
          setCalendarConnected(Boolean(calRes.value?.connected));
        }
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadData();
  }, []);

  function triggerToast(msg) {
    setSuccessToast(msg);
    setTimeout(() => setSuccessToast(""), 4000);
  }

  async function connectCalendar() {
    try {
      const data = await api("/calendar/oauth/url");
      if (data.url) window.location.href = data.url;
    } catch (err) {
      setError(err.message || "Failed to initiate Google Calendar connection");
    }
  }

  // --- Consultation / Visit Handlers ---
  function handleStartConsultation(appt) {
    if (!appt) return;
    navigate(`/doctor/appointments/${appt.id}`);
  }

  async function handleSubmitVisit(appointmentId, payload) {
    setSubmittingVisit(true);
    setConsultationError("");
    try {
      const res = await api(`/appointments/${appointmentId}/complete`, {
        method: "POST",
        body: payload,
      });
      setConsultingAppt(null);
      const summaryNote = res?.postVisitSummary?._aiFailed
        ? "Consultation finalized with standard discharge note"
        : "Consultation completed and AI summary generated";
      triggerToast(formatIntegrationSummary(res?.integrations, "patient").buildToast(summaryNote));
      setActiveTab("completed");
      await loadData();
    } catch (err) {
      setConsultationError(err.message || "Failed to complete visit");
    } finally {
      setSubmittingVisit(false);
    }
  }

  // --- Reschedule Handlers ---
  function startReschedule(appt) {
    setReschedulingAppt(appt);
    setRescheduleError("");
    setRescheduleSuccess("");
    setSelectedSlot("");
    const defaultDate = getClinicDateKey(appt.slotStart);
    setRescheduleDate(defaultDate);
    fetchSlotsForDate(appt.doctorId, defaultDate);
  }

  async function fetchSlotsForDate(docId, date) {
    if (!date || !docId) return;
    setLoadingSlots(true);
    setRescheduleError("");
    setSelectedSlot("");
    try {
      const data = await api(`/doctors/${docId}/slots?date=${date}`);
      syncClinicTimezone(data?.clinicTimezone);
      if (!data.available) {
        setAvailableSlots([]);
        setRescheduleError(data.reason || "You are unavailable on this date");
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
      const feedback = formatIntegrationSummary(res?.integrations, "patient").buildToast("Appointment rescheduled");
      setRescheduleSuccess(feedback);
      setTimeout(() => {
        setReschedulingAppt(null);
        triggerToast(feedback);
        loadData();
      }, 900);
    } catch (err) {
      setRescheduleError(err.message || "Failed to reschedule appointment");
    } finally {
      setRescheduling(false);
    }
  }

  // --- Cancel Handlers ---
  function startCancel(appt) {
    setCancellingAppt(appt);
    setCancelError("");
  }

  async function confirmCancel() {
    if (!cancellingAppt) return;
    setCancelling(true);
    setCancelError("");
    try {
      const res = await api(`/appointments/${cancellingAppt.id}/cancel`, { method: "POST" });
      setCancellingAppt(null);
      triggerToast(formatIntegrationSummary(res?.integrations, "patient").buildToast("Appointment cancelled"));
      loadData();
    } catch (err) {
      setCancelError(err.message || "Failed to cancel appointment");
    } finally {
      setCancelling(false);
    }
  }

  // --- Filtering & Sorting ---
  const todayStr = getClinicTodayDateStr();
  const isToday = (isoDate) => {
    if (!isoDate) return false;
    return getClinicDateKey(isoDate) === todayStr;
  };

  const { activeUpcoming, overdue: overdueAppts } = splitBookedAppointments(appointments);
  const todayAppts = activeUpcoming.filter((a) => isToday(a.slotStart));
  const completedAppts = appointments.filter((a) => a.status === "COMPLETED");
  const cancelledAppts = appointments.filter((a) => a.status === "CANCELLED" || a.status === "CANCELLED_BY_LEAVE");

  const filteredAppointments = appointments.filter((a) => {
    const temporal = classifyAppointmentTemporal(a);
    // Tab filter - separates active upcoming/ongoing vs overdue uncompleted BOOKED visits
    if (activeTab === "queue") {
      if (temporal !== "UPCOMING" && temporal !== "ONGOING") return false;
    } else if (activeTab === "today") {
      if ((temporal !== "UPCOMING" && temporal !== "ONGOING") || !isToday(a.slotStart)) return false;
    } else if (activeTab === "overdue") {
      if (temporal !== "OVERDUE") return false;
    } else if (activeTab === "completed") {
      if (a.status !== "COMPLETED") return false;
    } else if (activeTab === "cancelled") {
      if (a.status !== "CANCELLED" && a.status !== "CANCELLED_BY_LEAVE") return false;
    } else {
      if (temporal !== "UPCOMING" && temporal !== "ONGOING") return false;
    }

    // Urgency filter (unassessed appointments stay visible under ALL and UNASSESSED, excluded from assessed HIGH/MEDIUM/LOW)
    if (urgencyFilter !== "ALL") {
      const info = getAiUrgencyInfo(a);
      if (urgencyFilter === "UNASSESSED") {
        if (info.isAssessed) return false;
      } else if (!info.isAssessed || info.urgency !== urgencyFilter) {
        return false;
      }
    }

    // Search filter (patient name, email, or chief complaint)
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const nameMatch = a.patient?.name?.toLowerCase().includes(q);
      const emailMatch = a.patient?.email?.toLowerCase().includes(q);
      const complaintMatch = a.preVisitSummary?.chiefComplaint?.toLowerCase().includes(q);
      const symptomMatch = a.symptomText?.toLowerCase().includes(q);
      if (!nameMatch && !emailMatch && !complaintMatch && !symptomMatch) return false;
    }

    return true;
  });

  const currentDateFormatted = formatClinicDate(new Date(), {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  return (
    <div className="min-h-screen bg-transparent text-slate-800 antialiased flex flex-col font-sans">
      {/* Vitalis Doctor Header */}
      <DoctorHeader
        user={user}
        doctorProfile={doctorProfile}
        calendarConnected={calendarConnected}
        onConnectCalendar={connectCalendar}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />

      {/* Main Clinical Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-10 pt-6 sm:pt-8 pb-20">
        {/* Workspace Title & Quick Actions */}
        <header className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="font-manrope font-bold text-2xl sm:text-3xl text-slate-900 tracking-tight">
                {doctorName}'s Clinical Desk
              </h1>
              <span className="hidden sm:inline-block text-[11px] font-bold tracking-wider uppercase px-3 py-1 bg-teal-500/15 text-teal-900 rounded-full border border-teal-500/25 shadow-xs">
                Active Session
              </span>
            </div>
            <p className="font-sans text-xs sm:text-sm text-slate-600 mt-1 font-medium">
              {currentDateFormatted} · Practice Specialization: {doctorProfile?.specialization || "General Practice"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={loadData}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-teal-900 vitalis-btn-secondary rounded-xl shadow-xs"
              title="Refresh queue data"
            >
              <span className={`material-symbols-outlined text-[16px] text-teal-700 ${loading ? "animate-spin" : ""}`}>
                refresh
              </span>
              <span>Refresh Queue</span>
            </button>
          </div>
        </header>

        {/* Global Toast Notification */}
        {successToast && (
          <div className="mb-6 p-4 bg-emerald-500/15 text-emerald-900 rounded-2xl border border-emerald-500/25 text-xs sm:text-sm flex items-center justify-between shadow-xs animate-in fade-in slide-in-from-top-2 font-medium">
            <div className="flex items-center gap-2.5">
              <span className="material-symbols-outlined text-[20px] text-emerald-700">
                check_circle
              </span>
              <span>{successToast}</span>
            </div>
            <button
              onClick={() => setSuccessToast("")}
              className="text-xs uppercase font-bold tracking-wider hover:underline text-emerald-800"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Global Error Banner */}
        {error && (
          <div className="mb-6 p-4 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs sm:text-sm flex items-center justify-between shadow-xs font-medium">
            <div className="flex items-center gap-2.5">
              <span className="material-symbols-outlined text-[20px] text-red-600">error</span>
              <span>{error}</span>
            </div>
            <button
              onClick={() => setError("")}
              className="text-xs uppercase font-bold tracking-wider hover:underline text-red-700"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Clinical KPI Metrics Bar */}
        <DoctorMetricsBar appointments={appointments} loading={loading} />

        {/* Workspace Layout Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Main Patient Queue / Appointments Column (8 cols) */}
          <div className="lg:col-span-8 space-y-6">
            {/* Filter & Segment Controls Card */}
            <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 space-y-4 shadow-sm">
              {/* Segmented Queue Tabs */}
              <div className="flex items-center gap-1.5 p-1 bg-white/50 backdrop-blur-md rounded-xl border border-white/80 overflow-x-auto shadow-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab("queue")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                    activeTab === "queue"
                      ? "bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">pending_actions</span>
                  <span>Active Queue ({activeUpcoming.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("today")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                    activeTab === "today"
                      ? "bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">today</span>
                  <span>Today's Visits ({todayAppts.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("overdue")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                    activeTab === "overdue"
                      ? "bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">schedule</span>
                  <span>Overdue ({overdueAppts.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("completed")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                    activeTab === "completed"
                      ? "bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">task_alt</span>
                  <span>Completed ({completedAppts.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("cancelled")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                    activeTab === "cancelled"
                      ? "bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">event_busy</span>
                  <span>Cancelled ({cancelledAppts.length})</span>
                </button>
              </div>

              {/* Search & Urgency Filters */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
                {/* Search input */}
                <div className="relative flex-1">
                  <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">
                    search
                  </span>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search by patient name, email, or symptoms..."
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

                {/* AI-Assessed Urgency Filter Pills */}
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider mr-1 hidden sm:inline">
                    AI-Assessed Urgency:
                  </span>
                  {["ALL", "HIGH", "MEDIUM", "LOW", "UNASSESSED"].map((level) => (
                    <button
                      key={level}
                      type="button"
                      onClick={() => setUrgencyFilter(level)}
                      className={`px-3 py-1 rounded-xl text-[11px] font-bold tracking-wide transition-all ${
                        urgencyFilter === level
                          ? level === "HIGH"
                            ? "bg-red-600 text-white shadow-xs"
                            : level === "MEDIUM"
                            ? "bg-amber-600 text-white shadow-xs"
                            : level === "LOW"
                            ? "bg-emerald-600 text-white shadow-xs"
                            : level === "UNASSESSED"
                            ? "bg-slate-700 text-white shadow-xs"
                            : "vitalis-btn-primary text-white shadow-xs"
                          : "bg-white/60 text-slate-700 hover:bg-white/90 border border-white/80"
                      }`}
                    >
                      {level === "UNASSESSED" ? "Needs Review" : level}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Patient Cards List */}
            <div className="space-y-4">
              {loading ? (
                // Loading Skeletons
                <div className="space-y-4">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="vitalis-glass-card rounded-2xl p-6 animate-pulse space-y-4 shadow-sm"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-11 h-11 rounded-2xl bg-teal-500/10"></div>
                          <div className="space-y-2">
                            <div className="h-4 w-32 bg-slate-200/60 rounded"></div>
                            <div className="h-3 w-24 bg-slate-200/40 rounded"></div>
                          </div>
                        </div>
                        <div className="h-6 w-24 bg-slate-200/60 rounded-full"></div>
                      </div>
                      <div className="h-16 bg-white/40 rounded-xl"></div>
                    </div>
                  ))}
                </div>
              ) : filteredAppointments.length > 0 ? (
                filteredAppointments.map((appt) => (
                  <DoctorAppointmentCard
                    key={appt.id}
                    appointment={appt}
                    onStartConsultation={handleStartConsultation}
                    onViewCompletedVisit={setCompletedViewAppt}
                    onReschedule={startReschedule}
                    onCancel={startCancel}
                  />
                ))
              ) : (
                // Rich Empty State
                <div className="vitalis-glass-card rounded-3xl p-10 text-center space-y-3 shadow-sm">
                  <div className="w-16 h-16 rounded-2xl bg-teal-500/10 text-teal-800 border border-teal-500/20 mx-auto flex items-center justify-center shadow-xs">
                    <span className="material-symbols-outlined text-[32px]">
                      {activeTab === "completed"
                        ? "task_alt"
                        : activeTab === "cancelled"
                        ? "event_busy"
                        : "event_available"}
                    </span>
                  </div>
                  <h3 className="font-manrope font-bold text-base text-slate-900">
                    {searchQuery || urgencyFilter !== "ALL"
                      ? "No matching appointments found"
                      : activeTab === "today"
                      ? "No upcoming consultations remaining for today"
                      : activeTab === "overdue"
                      ? "No overdue uncompleted consultations"
                      : activeTab === "completed"
                      ? "No completed consultation records yet"
                      : activeTab === "cancelled"
                      ? "No cancelled appointments"
                      : "No active patients in queue"}
                  </h3>
                  <p className="font-sans text-xs text-slate-600 max-w-sm mx-auto leading-relaxed font-medium">
                    {searchQuery || urgencyFilter !== "ALL"
                      ? "Try adjusting your search criteria or resetting urgency filters."
                      : "Upcoming confirmed patient appointments will appear here with pre-visit intake information."}
                  </p>
                  {(searchQuery || urgencyFilter !== "ALL") && (
                    <button
                      onClick={() => {
                        setSearchQuery("");
                        setUrgencyFilter("ALL");
                      }}
                      className="inline-flex items-center gap-1 text-xs font-bold text-teal-800 hover:underline mt-2"
                    >
                      <span>Clear All Filters</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Clinical Sidebar Column (4 cols) */}
          <div className="lg:col-span-4 space-y-6">
            {/* Practice Schedule & Weekly Hours Card */}
            <DoctorScheduleCard
              doctorProfile={doctorProfile}
              loading={loading}
              onEditSchedule={() => setEditingSchedule(true)}
            />

            {/* Quick Clinical Guidance & Protocol Card */}
            <div className="vitalis-glass-card rounded-2xl p-5 space-y-4 shadow-sm">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-teal-500/15 text-teal-800 border border-teal-500/25 flex items-center justify-center shadow-xs">
                  <span className="material-symbols-outlined text-[20px]">verified_user</span>
                </div>
                <h3 className="font-manrope font-bold text-sm text-slate-900">
                  Clinical Protocol Reminders
                </h3>
              </div>

              <ul className="space-y-2.5 text-xs text-slate-700 leading-relaxed font-medium">
                <li className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[16px] text-teal-600 shrink-0 mt-0.5">
                    check
                  </span>
                  <span>Review AI pre-visit chief complaint before entering consultation.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[16px] text-teal-600 shrink-0 mt-0.5">
                    check
                  </span>
                  <span>Ensure all dosage and duration values are specified for automated reminders.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[16px] text-teal-600 shrink-0 mt-0.5">
                    check
                  </span>
                  <span>Google Calendar synchronizes automatically upon confirmation and completion.</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </main>

      {/* Active Consultation & Prescription Modal */}
      {consultingAppt && (
        <DoctorConsultationModal
          appointment={consultingAppt}
          submitting={submittingVisit}
          error={consultationError}
          onSubmit={handleSubmitVisit}
          onClose={() => !submittingVisit && setConsultingAppt(null)}
        />
      )}

      {/* Completed Visit Summary & Chart Review Modal */}
      {completedViewAppt && (
        <DoctorCompletedVisitModal
          appointment={completedViewAppt}
          onClose={() => setCompletedViewAppt(null)}
        />
      )}

      {/* Edit Practice Schedule Modal */}
      {editingSchedule && (
        <DoctorEditScheduleModal
          doctorProfile={doctorProfile}
          onSaved={handleScheduleSaved}
          onClose={() => setEditingSchedule(false)}
        />
      )}

      {/* Doctor Reschedule Modal */}
      {reschedulingAppt && (
        <DoctorRescheduleModal
          appointment={reschedulingAppt}
          rescheduleDate={rescheduleDate}
          onDateChange={(newDate) => {
            setRescheduleDate(newDate);
            fetchSlotsForDate(reschedulingAppt.doctorId, newDate);
          }}
          availableSlots={availableSlots}
          selectedSlot={selectedSlot}
          onSelectSlot={setSelectedSlot}
          loadingSlots={loadingSlots}
          rescheduleError={rescheduleError}
          rescheduleSuccess={rescheduleSuccess}
          rescheduling={rescheduling}
          onConfirm={confirmReschedule}
          onClose={() => !rescheduling && setReschedulingAppt(null)}
        />
      )}

      {/* Doctor Cancel Modal */}
      {cancellingAppt && (
        <DoctorCancelModal
          appointment={cancellingAppt}
          cancelling={cancelling}
          cancelError={cancelError}
          onConfirmCancel={confirmCancel}
          onClose={() => !cancelling && setCancellingAppt(null)}
        />
      )}
    </div>
  );
}
