import { useEffect, useState } from "react";
import { api, getUser } from "../../api";
import { formatClinicDate, formatDoctorName } from "../../utils/formatters";
import DoctorHeader from "../../components/doctor/DoctorHeader.jsx";
import DoctorEditScheduleModal from "../../components/doctor/DoctorEditScheduleModal.jsx";
import DoctorRequestLeaveModal from "../../components/doctor/DoctorRequestLeaveModal.jsx";

const ALL_DAYS = [
  { key: "mon", label: "Monday" },
  { key: "tue", label: "Tuesday" },
  { key: "wed", label: "Wednesday" },
  { key: "thu", label: "Thursday" },
  { key: "fri", label: "Friday" },
  { key: "sat", label: "Saturday" },
  { key: "sun", label: "Sunday" },
];

export default function DoctorSchedule() {
  const user = getUser();
  const doctorName = formatDoctorName(user?.name || "Doctor");

  const [doctorProfile, setDoctorProfile] = useState(null);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [calendarConnected, setCalendarConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [successToast, setSuccessToast] = useState("");
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [requestingLeave, setRequestingLeave] = useState(false);

  function loadScheduleData() {
    setLoading(true);
    setError("");
    Promise.allSettled([
      api("/doctors/me"),
      api("/doctors/me/leave-requests"),
      api("/calendar/status"),
    ])
      .then(([profileRes, requestsRes, calRes]) => {
        if (profileRes.status === "fulfilled") {
          setDoctorProfile(profileRes.value);
        } else {
          setError(profileRes.reason?.message || "Failed to load doctor schedule data");
        }

        if (requestsRes.status === "fulfilled") {
          setLeaveRequests(Array.isArray(requestsRes.value) ? requestsRes.value : []);
        }

        if (calRes.status === "fulfilled") {
          setCalendarConnected(Boolean(calRes.value?.connected));
        }
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadScheduleData();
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

  function handleScheduleSaved(updatedProfile) {
    if (updatedProfile) {
      setDoctorProfile(updatedProfile);
    }
    loadScheduleData();
    if (updatedProfile?.warning) {
      setSuccessToast(updatedProfile.warning);
    } else {
      setSuccessToast("Practice schedule and consultation slot duration updated successfully!");
    }
  }

  function handleLeaveRequestSubmitted() {
    loadScheduleData();
    setSuccessToast("Leave request submitted for administrator approval.");
  }

  const workingHours = doctorProfile?.workingHours || {};
  const leaves = Array.isArray(doctorProfile?.leaves) ? doctorProfile.leaves : [];
  const slotMin = doctorProfile?.slotDurationMin || 30;

  return (
    <div className="min-h-screen bg-transparent text-slate-800 antialiased flex flex-col font-sans">
      {/* Vitalis Doctor Header */}
      <DoctorHeader
        user={user}
        doctorProfile={doctorProfile}
        calendarConnected={calendarConnected}
        onConnectCalendar={connectCalendar}
        activeTab="schedule"
      />

      {/* Main Schedule Workspace Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-10 pt-6 sm:pt-8 pb-20">
        {/* Workspace Title & Quick Actions */}
        <header className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-manrope font-bold text-2xl sm:text-3xl text-slate-900 tracking-tight">
                My Practice Schedule
              </h1>
              <span className="hidden sm:inline-block text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 bg-teal-500/15 text-teal-900 rounded-full border border-teal-500/25">
                Practice Management
              </span>
            </div>
            <p className="font-sans text-xs sm:text-sm text-slate-600 mt-1 font-medium">
              Manage weekly consultation hours, appointment slot duration, and scheduled leave dates.
            </p>
          </div>

          <div className="flex items-center gap-2.5 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setRequestingLeave(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 vitalis-btn-secondary text-slate-800 rounded-xl text-xs sm:text-sm font-bold shadow-xs transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/30"
            >
              <span className="material-symbols-outlined text-[18px] text-teal-700">event_busy</span>
              <span>Request Leave</span>
            </button>

            <button
              type="button"
              onClick={() => setEditingSchedule(true)}
              className="inline-flex items-center gap-2 px-4 py-2 vitalis-btn-primary rounded-xl text-xs sm:text-sm font-bold shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            >
              <span className="material-symbols-outlined text-[18px]">edit_calendar</span>
              <span>Edit Schedule</span>
            </button>

            <button
              type="button"
              onClick={loadScheduleData}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-teal-900 vitalis-btn-secondary rounded-xl transition-all shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-500/30 disabled:opacity-50"
              title="Refresh schedule data"
            >
              <span className={`material-symbols-outlined text-[16px] text-teal-700 ${loading ? "animate-spin" : ""}`}>
                refresh
              </span>
              <span>Refresh</span>
            </button>
          </div>
        </header>

        {/* Global Success Toast */}
        {successToast && (
          <div className="mb-6 p-4 bg-emerald-500/15 text-emerald-900 rounded-2xl border border-emerald-500/25 text-xs sm:text-sm flex items-center justify-between shadow-xs animate-in fade-in slide-in-from-top-2 font-medium">
            <div className="flex items-center gap-2.5">
              <span className="material-symbols-outlined text-[20px] text-emerald-700">
                check_circle
              </span>
              <span className="font-bold">{successToast}</span>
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
          <div className="mb-6 p-4 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs sm:text-sm flex items-center justify-between shadow-xs animate-in fade-in slide-in-from-top-2 font-medium">
            <div className="flex items-center gap-2.5">
              <span className="material-symbols-outlined text-[20px] text-red-600">error</span>
              <span className="font-bold">{error}</span>
            </div>
            <button
              onClick={() => setError("")}
              className="text-xs uppercase font-bold tracking-wider hover:underline text-red-700"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Overview Stats Strip */}
        <section aria-label="Schedule Overview Metrics" className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
          <div className="vitalis-glass-card rounded-2xl p-4 flex items-center gap-3.5 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shrink-0">
              <span className="material-symbols-outlined text-[22px] text-teal-700">timer</span>
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                Slot Duration
              </span>
              <span className="font-manrope font-bold text-lg sm:text-xl text-slate-900">
                {slotMin} mins
              </span>
            </div>
          </div>

          <div className="vitalis-glass-card rounded-2xl p-4 flex items-center gap-3.5 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-900 flex items-center justify-center border border-emerald-500/25 shrink-0">
              <span className="material-symbols-outlined text-[22px] text-emerald-700">calendar_month</span>
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                Working Days
              </span>
              <span className="font-manrope font-bold text-lg sm:text-xl text-slate-900">
                {Object.keys(workingHours).filter((k) => Array.isArray(workingHours[k]) && workingHours[k].length === 2).length} / 7
              </span>
            </div>
          </div>

          <div className="vitalis-glass-card rounded-2xl p-4 flex items-center gap-3.5 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-red-500/15 text-red-900 flex items-center justify-center border border-red-500/25 shrink-0">
              <span className="material-symbols-outlined text-[22px] text-red-600">event_busy</span>
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                Scheduled Leaves
              </span>
              <span className="font-manrope font-bold text-lg sm:text-xl text-slate-900">
                {leaves.length}
              </span>
            </div>
          </div>

          <div className="vitalis-glass-card rounded-2xl p-4 flex items-center gap-3.5 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-950 flex items-center justify-center border border-amber-500/25 shrink-0">
              <span className="material-symbols-outlined text-[22px] text-amber-700">pending_actions</span>
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                Leave Requests
              </span>
              <span className="font-manrope font-bold text-lg sm:text-xl text-slate-900">
                {leaveRequests.filter((r) => r.status === "REQUESTED").length}
              </span>
            </div>
          </div>
        </section>

        {/* 2-Column Responsive Workspace Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Weekly Operating Hours (8 cols) */}
          <div className="lg:col-span-8 space-y-6">
            {/* Weekly Schedule Card */}
            <div className="vitalis-glass-card rounded-3xl p-5 sm:p-6 space-y-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-200/60 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shrink-0">
                    <span className="material-symbols-outlined text-[22px] text-teal-700">schedule</span>
                  </div>
                  <div>
                    <h2 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
                      Weekly Practice Hours
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5 font-medium">
                      Configured operating hours for automated online patient booking
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setEditingSchedule(true)}
                  className="text-xs font-bold text-teal-800 hover:underline inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[16px]">edit</span>
                  <span>Edit</span>
                </button>
              </div>

              {loading ? (
                <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-500">
                  <span className="material-symbols-outlined text-3xl animate-spin text-teal-600">
                    progress_activity
                  </span>
                  <span className="text-xs font-medium">Loading schedule configuration...</span>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {ALL_DAYS.map(({ key, label }) => {
                    const hours = workingHours[key];
                    const isOpen = Array.isArray(hours) && hours.length === 2;

                    return (
                      <div
                        key={key}
                        className={`p-4 rounded-2xl border transition-all flex items-center justify-between shadow-xs ${
                          isOpen
                            ? "bg-white/60 border-white/80"
                            : "bg-white/30 border-white/50 opacity-65"
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`w-2.5 h-2.5 rounded-full ${
                              isOpen ? "bg-emerald-500 ring-4 ring-emerald-500/20" : "bg-slate-400"
                            }`}
                          />
                          <span className="text-xs sm:text-sm font-bold text-slate-900">{label}</span>
                        </div>

                        <div>
                          {isOpen ? (
                            <span className="text-xs font-bold text-teal-900 bg-teal-500/15 px-3 py-1 rounded-xl border border-teal-500/25">
                              {hours[0]} – {hours[1]}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-500 italic px-3 py-1 bg-white/40 rounded-xl border border-white/60 font-medium">
                              Closed
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Dedicated Leave Requests Card */}
            <div className="vitalis-glass-card rounded-3xl p-5 sm:p-6 space-y-4 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-200/60 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-950 flex items-center justify-center border border-amber-500/25 shrink-0">
                    <span className="material-symbols-outlined text-[22px] text-amber-700">pending_actions</span>
                  </div>
                  <div>
                    <h2 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
                      Leave Requests
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5 font-medium">
                      Submitted dates of absence and administrative approval status
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setRequestingLeave(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 vitalis-btn-secondary text-teal-900 rounded-xl text-xs font-bold transition-all shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px] text-teal-700">add</span>
                  <span>Request Leave</span>
                </button>
              </div>

              {leaveRequests.length > 0 ? (
                <div className="space-y-3">
                  {leaveRequests.map((req) => {
                    const isPending = req.status === "REQUESTED";
                    const isApproved = req.status === "APPROVED";
                    const isRejected = req.status === "REJECTED";

                    return (
                      <div
                        key={req.id}
                        className={`p-4 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs ${
                          isPending
                            ? "bg-amber-500/10 border-amber-500/20"
                            : isApproved
                            ? "bg-emerald-500/10 border-emerald-500/20"
                            : "bg-white/40 border-white/60"
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="material-symbols-outlined text-[18px] text-slate-600">
                              calendar_today
                            </span>
                            <span className="font-manrope font-bold text-sm text-slate-900">
                              {req.date}
                            </span>
                            {req.reason && (
                              <span className="text-xs text-slate-600 font-medium">
                                — {req.reason}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 font-medium">
                            Requested on {formatClinicDate(req.createdAt, { month: "short", day: "numeric", year: "numeric" })}
                            {req.reviewedAt && ` • Reviewed on ${formatClinicDate(req.reviewedAt, { month: "short", day: "numeric", year: "numeric" })}`}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 self-start sm:self-auto">
                          {isPending && (
                            <div className="flex flex-col sm:items-end">
                              <span className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider rounded-full bg-amber-500/15 text-amber-950 border border-amber-500/25 inline-flex items-center gap-1 shadow-xs">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                                PENDING
                              </span>
                              <span className="text-[10px] text-amber-800 mt-0.5 font-medium">
                                Awaiting administrator approval
                              </span>
                            </div>
                          )}

                          {isApproved && (
                            <div className="flex flex-col sm:items-end">
                              <span className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider rounded-full bg-emerald-500/15 text-emerald-900 border border-emerald-500/25 inline-flex items-center gap-1 shadow-xs">
                                <span className="material-symbols-outlined text-[14px] text-emerald-700">check</span>
                                APPROVED
                              </span>
                              <span className="text-[10px] text-emerald-800 mt-0.5 font-medium">
                                Active scheduled leave
                              </span>
                            </div>
                          )}

                          {isRejected && (
                            <div className="flex flex-col sm:items-end">
                              <span className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider rounded-full bg-slate-200/70 text-slate-700 border border-slate-300 inline-flex items-center gap-1 shadow-xs">
                                <span className="material-symbols-outlined text-[14px] text-slate-600">close</span>
                                REJECTED
                              </span>
                              <span className="text-[10px] text-slate-600 mt-0.5 font-medium">
                                Request declined
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-6 bg-white/40 rounded-2xl text-center space-y-2 border border-white/60">
                  <p className="text-xs text-slate-500 font-medium">
                    No leave requests submitted yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => setRequestingLeave(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-800 hover:underline"
                  >
                    <span className="material-symbols-outlined text-[16px]">add_circle</span>
                    <span>Submit your first leave request</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right Sidebar Column (4 cols) */}
          <div className="lg:col-span-4 space-y-6">
            {/* Google Calendar Synchronization Card */}
            <div className="vitalis-glass-card rounded-3xl p-5 space-y-4 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shrink-0">
                  <span className="material-symbols-outlined text-[22px] text-teal-700">cloud_sync</span>
                </div>
                <div>
                  <h3 className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                    Calendar Synchronization
                  </h3>
                  <p className="text-xs text-slate-600 font-medium">
                    {calendarConnected ? "Synchronized with Google Calendar" : "Not connected"}
                  </p>
                </div>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed font-medium">
                Confirmed patient appointments and scheduled leaves are synchronized with your Google Calendar to prevent scheduling conflicts.
              </p>

              {calendarConnected ? (
                <div className="p-3 bg-emerald-500/15 rounded-xl border border-emerald-500/25 text-xs text-emerald-900 flex items-center gap-2 font-bold shadow-xs">
                  <span className="material-symbols-outlined text-[18px] text-emerald-700">check_circle</span>
                  <span>Google Calendar Sync is Active</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={connectCalendar}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 vitalis-btn-secondary text-teal-900 rounded-xl text-xs font-bold transition-all shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                >
                  <span className="material-symbols-outlined text-[18px] text-teal-700">calendar_today</span>
                  <span>Connect Google Calendar</span>
                </button>
              )}
            </div>

            {/* Scheduled Leave & Blocked Dates Card */}
            <div className="vitalis-glass-card rounded-3xl p-5 space-y-3.5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-red-500/15 text-red-900 flex items-center justify-center border border-red-500/25 shrink-0">
                    <span className="material-symbols-outlined text-[20px] text-red-600">event_busy</span>
                  </div>
                  <h3 className="font-manrope font-bold text-sm text-slate-900">
                    Active Scheduled Leaves
                  </h3>
                </div>

                {leaves.length > 0 && (
                  <span className="text-[10px] bg-red-500/15 text-red-900 font-bold px-2.5 py-0.5 rounded-full border border-red-500/25">
                    {leaves.length} {leaves.length === 1 ? "Date" : "Dates"}
                  </span>
                )}
              </div>

              {leaves.length > 0 ? (
                <div className="space-y-2 text-xs pt-1">
                  {leaves.map((leave) => (
                    <div
                      key={leave.id || leave.date}
                      className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-between gap-2 shadow-xs"
                    >
                      <div className="flex items-center gap-2 text-red-900 font-bold">
                        <span className="material-symbols-outlined text-[16px] text-red-600">event_busy</span>
                        <span>{leave.date}</span>
                      </div>
                      {leave.reason && (
                        <span className="text-[11px] text-red-700 truncate max-w-[140px] font-medium">
                          {leave.reason}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-3 bg-white/40 rounded-xl text-center text-xs text-slate-500 border border-white/60">
                  <span className="text-emerald-800 font-bold flex items-center justify-center gap-1.5">
                    <span className="material-symbols-outlined text-[16px] text-emerald-600">check_circle</span>
                    No active leaves scheduled
                  </span>
                </div>
              )}
            </div>

            {/* Clinical Schedule Guidelines Card */}
            <div className="vitalis-glass-card rounded-3xl p-5 space-y-3.5 shadow-sm">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shrink-0">
                  <span className="material-symbols-outlined text-[20px] text-teal-700">verified_user</span>
                </div>
                <h3 className="font-manrope font-bold text-sm text-slate-900">
                  Schedule Guidelines
                </h3>
              </div>

              <ul className="space-y-2.5 text-xs text-slate-600 leading-relaxed font-medium">
                <li className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[16px] text-teal-700 shrink-0 mt-0.5">
                    check
                  </span>
                  <span>Submit leave requests in advance for administrative approval.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[16px] text-teal-700 shrink-0 mt-0.5">
                    check
                  </span>
                  <span>Approved leaves automatically cancel and notify booked patients.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[16px] text-teal-700 shrink-0 mt-0.5">
                    check
                  </span>
                  <span>Slot duration controls generated appointment slots ({slotMin} mins).</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="material-symbols-outlined text-[16px] text-teal-700 shrink-0 mt-0.5">
                    check
                  </span>
                  <span>Active leaves block availability across all time slots for that date.</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </main>

      {/* Edit Practice Schedule Modal */}
      {editingSchedule && (
        <DoctorEditScheduleModal
          doctorProfile={doctorProfile}
          onSaved={handleScheduleSaved}
          onClose={() => setEditingSchedule(false)}
        />
      )}

      {/* Request Leave Modal */}
      {requestingLeave && (
        <DoctorRequestLeaveModal
          onRequestSubmitted={handleLeaveRequestSubmitted}
          onClose={() => setRequestingLeave(false)}
        />
      )}
    </div>
  );
}
