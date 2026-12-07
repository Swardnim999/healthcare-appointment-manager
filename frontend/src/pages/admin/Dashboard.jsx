import { useState, useEffect } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { api, getUser } from "../../api";
import AdminHeader from "../../components/admin/AdminHeader.jsx";
import AdminMetricsBar from "../../components/admin/AdminMetricsBar.jsx";
import AdminDoctorCard from "../../components/admin/AdminDoctorCard.jsx";
import AdminCreateDoctorModal from "../../components/admin/AdminCreateDoctorModal.jsx";
import AdminEditDoctorModal from "../../components/admin/AdminEditDoctorModal.jsx";
import AdminLeaveSection from "../../components/admin/AdminLeaveSection.jsx";
import AdminAppointmentCard from "../../components/admin/AdminAppointmentCard.jsx";
import AdminViewAppointmentModal from "../../components/admin/AdminViewAppointmentModal.jsx";
import AdminRescheduleModal from "../../components/admin/AdminRescheduleModal.jsx";
import AdminCancelModal from "../../components/admin/AdminCancelModal.jsx";
import { formatClinicDate, getClinicDateKey } from "../../utils/formatters";
import { classifyAppointmentTemporal, formatIntegrationSummary } from "../../utils/clinicalHelpers";

export default function AdminDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get("tab") || "overview";

  const user = getUser();
  const [activeTab, setActiveTab] = useState(urlTab);

  useEffect(() => {
    if (urlTab && urlTab !== activeTab) {
      setActiveTab(urlTab);
    }
  }, [urlTab]);

  function handleTabChange(newTab) {
    setActiveTab(newTab);
    if (newTab === "overview") {
      setSearchParams({});
    } else {
      setSearchParams({ tab: newTab });
    }
  }

  // Core Data States
  const [analytics, setAnalytics] = useState(null);
  const [doctors, setDoctors] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [successToast, setSuccessToast] = useState("");

  // Filters for Appointments tab
  const [apptSearch, setApptSearch] = useState("");
  const [apptDoctorFilter, setApptDoctorFilter] = useState("ALL");
  const [apptStatusFilter, setApptStatusFilter] = useState("ALL");
  const [apptDateFilter, setApptDateFilter] = useState("");

  // Filters for Doctors tab
  const [doctorSearch, setDoctorSearch] = useState("");

  // Modals state
  const [creatingDoctor, setCreatingDoctor] = useState(false);
  const [editingDoctor, setEditingDoctor] = useState(null);
  const [leaveTargetDoctorId, setLeaveTargetDoctorId] = useState("");
  const [viewingAppt, setViewingAppt] = useState(null);
  const [reschedulingAppt, setReschedulingAppt] = useState(null);
  const [cancellingAppt, setCancellingAppt] = useState(null);

  function loadAllData() {
    setLoading(true);
    setError("");
    Promise.allSettled([
      api("/admin/analytics"),
      api("/admin/doctors"),
      api("/admin/appointments"),
    ])
      .then(([analyticsRes, doctorsRes, apptsRes]) => {
        if (analyticsRes.status === "fulfilled") {
          setAnalytics(analyticsRes.value);
        }
        if (doctorsRes.status === "fulfilled") {
          setDoctors(doctorsRes.value || []);
        }
        if (apptsRes.status === "fulfilled") {
          setAppointments(apptsRes.value || []);
        }
      })
      .catch((err) => {
        setError(err.message || "Failed to load clinic administration data");
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadAllData();
  }, []);

  function handleDoctorCreated() {
    setSuccessToast("New doctor account and practice schedule created successfully!");
    loadAllData();
  }

  function handleDoctorSaved() {
    setSuccessToast("Doctor profile and working hours updated successfully!");
    loadAllData();
  }

  function handleScheduleLeaveForDoctor(doctor) {
    setLeaveTargetDoctorId(doctor.id);
    handleTabChange("leaves");
  }

  // Filtered Doctors
  const filteredDoctors = doctors.filter((doc) => {
    if (!doctorSearch.trim()) return true;
    const q = doctorSearch.toLowerCase().trim();
    const nameMatch = (doc.user?.name || "").toLowerCase().includes(q);
    const emailMatch = (doc.user?.email || "").toLowerCase().includes(q);
    const specMatch = (doc.specialization || "").toLowerCase().includes(q);
    return nameMatch || emailMatch || specMatch;
  });

  // Filtered Appointments
  const filteredAppointments = appointments.filter((appt) => {
    const temporal = classifyAppointmentTemporal(appt);
    if (apptDoctorFilter !== "ALL" && appt.doctorId !== apptDoctorFilter) {
      return false;
    }
    if (apptStatusFilter === "ACTIVE") {
      if (temporal !== "UPCOMING" && temporal !== "ONGOING") return false;
    } else if (apptStatusFilter === "OVERDUE") {
      if (temporal !== "OVERDUE") return false;
    } else if (apptStatusFilter !== "ALL" && appt.status !== apptStatusFilter) {
      return false;
    }
    if (apptDateFilter) {
      const apptDateClinic = getClinicDateKey(appt.slotStart);
      if (apptDateClinic !== apptDateFilter) return false;
    }
    if (apptSearch.trim()) {
      const q = apptSearch.toLowerCase().trim();
      const patientMatch =
        (appt.patient?.name || "").toLowerCase().includes(q) ||
        (appt.patient?.email || "").toLowerCase().includes(q);
      const docMatch =
        (appt.doctor?.user?.name || "").toLowerCase().includes(q) ||
        (appt.doctor?.specialization || "").toLowerCase().includes(q);
      const symptomMatch = (appt.symptomText || "").toLowerCase().includes(q);
      return patientMatch || docMatch || symptomMatch;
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
      {/* Vitalis Admin Header */}
      <AdminHeader
        user={user}
        activeTab={activeTab}
        onTabChange={handleTabChange}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-10 pt-6 sm:pt-8 pb-20">
        {/* Workspace Title & Quick Actions */}
        <header className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-manrope font-extrabold text-2xl sm:text-3xl text-slate-900 tracking-tight">
                {activeTab === "overview" && "Clinic Operations Overview"}
                {activeTab === "doctors" && "Doctor & Schedule Management"}
                {activeTab === "leaves" && "Doctor Leave & Conflict Management"}
                {activeTab === "appointments" && "Clinic Appointments Directory"}
              </h1>
              <span className="hidden sm:inline-block text-[11px] font-bold tracking-wider uppercase px-2.5 py-0.5 bg-teal-500/15 text-teal-900 rounded-full border border-teal-500/25 shadow-xs">
                Clinic HQ
              </span>
            </div>
            <p className="font-sans text-xs sm:text-sm text-slate-500 mt-1 font-medium">
              {currentDateFormatted} · Vitalis Health Integrated Medical Practice Management
            </p>
          </div>

          <div className="flex items-center gap-2.5 self-start sm:self-auto flex-wrap">
            {activeTab === "doctors" && (
              <button
                type="button"
                onClick={() => setCreatingDoctor(true)}
                className="inline-flex items-center gap-2 px-4 py-2 vitalis-btn-primary rounded-xl text-xs sm:text-sm font-bold shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              >
                <span className="material-symbols-outlined text-[18px]">person_add</span>
                <span>Add Doctor</span>
              </button>
            )}

            <button
              type="button"
              onClick={loadAllData}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-teal-900 vitalis-btn-secondary rounded-xl transition-all shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              title="Refresh clinic data"
            >
              <span className={`material-symbols-outlined text-[16px] text-teal-700 ${loading ? "animate-spin" : ""}`}>
                refresh
              </span>
              <span>Refresh Workspace</span>
            </button>
          </div>
        </header>

        {/* Global Toast Notification */}
        {successToast && (
          <div className="mb-6 p-4 bg-emerald-500/15 text-emerald-900 rounded-2xl border border-emerald-500/25 text-xs sm:text-sm flex items-center justify-between shadow-xs animate-in fade-in slide-in-from-top-2 font-medium">
            <div className="flex items-center gap-2.5">
              <span className="material-symbols-outlined text-[20px] text-emerald-700">check_circle</span>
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
          <div className="mb-6 p-4 bg-red-500/15 text-red-900 rounded-2xl border border-red-500/25 text-xs sm:text-sm flex items-center justify-between shadow-xs font-medium">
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

        {/* Top KPI Metrics Bar (Visible on all tabs) */}
        <AdminMetricsBar analytics={analytics} loading={loading} />

        {/* TAB 1: OVERVIEW */}
        {activeTab === "overview" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            {/* Quick Actions & Navigation Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
              {/* Card 1: Add / Manage Doctors */}
              <div className="vitalis-glass-card rounded-3xl p-5 space-y-4 flex flex-col justify-between shadow-sm">
                <div className="space-y-2">
                  <div className="w-11 h-11 rounded-2xl bg-teal-500/15 text-teal-900 flex items-center justify-center border border-teal-500/25 shadow-xs">
                    <span className="material-symbols-outlined text-[24px] text-teal-700">medical_services</span>
                  </div>
                  <h3 className="font-manrope font-bold text-base text-slate-900">
                    Practitioner Roster
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed font-medium">
                    Add new medical specialists, adjust consultation durations, and configure custom weekly working hours.
                  </p>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => handleTabChange("doctors")}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 vitalis-btn-secondary text-teal-900 rounded-xl text-xs font-bold transition-all shadow-xs"
                  >
                    <span>Doctors ({doctors.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatingDoctor(true)}
                    className="inline-flex items-center justify-center p-2 vitalis-btn-primary text-white rounded-xl text-xs font-bold shadow-xs transition-all"
                    title="Add Doctor"
                  >
                    <span className="material-symbols-outlined text-[18px]">person_add</span>
                  </button>
                </div>
              </div>

              {/* Card 2: Leave & Conflict Handling */}
              <div className="vitalis-glass-card rounded-3xl p-5 space-y-4 flex flex-col justify-between shadow-sm">
                <div className="space-y-2">
                  <div className="w-11 h-11 rounded-2xl bg-red-500/15 text-red-900 flex items-center justify-center border border-red-500/25 shadow-xs">
                    <span className="material-symbols-outlined text-[24px] text-red-600">event_busy</span>
                  </div>
                  <h3 className="font-manrope font-bold text-base text-slate-900">
                    Leave Management
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed font-medium">
                    Block doctor availability with automated patient cancellation notices, rebooking links, and calendar sync.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleTabChange("leaves")}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-red-500/15 hover:bg-red-500/25 text-red-900 border border-red-500/25 rounded-xl text-xs font-bold transition-all shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px] text-red-600">event_busy</span>
                  <span>Leaves & Conflicts</span>
                </button>
              </div>

              {/* Card 3: Appointment Oversight */}
              <div className="vitalis-glass-card rounded-3xl p-5 space-y-4 flex flex-col justify-between shadow-sm">
                <div className="space-y-2">
                  <div className="w-11 h-11 rounded-2xl bg-sky-500/15 text-sky-900 flex items-center justify-center border border-sky-500/25 shadow-xs">
                    <span className="material-symbols-outlined text-[24px] text-sky-700">calendar_month</span>
                  </div>
                  <h3 className="font-manrope font-bold text-base text-slate-900">
                    Appointment Oversight
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed font-medium">
                    Monitor upcoming visits, inspect clinical charts, reschedule bookings, and manage clinic attendance.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleTabChange("appointments")}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 vitalis-btn-secondary text-sky-950 border-sky-500/20 rounded-xl text-xs font-bold transition-all shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px] text-sky-700">visibility</span>
                  <span>Appointments ({appointments.length})</span>
                </button>
              </div>

              {/* Card 4: Security & Audit Center */}
              <div className="vitalis-glass-card rounded-3xl p-5 space-y-4 flex flex-col justify-between shadow-sm">
                <div className="space-y-2">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 text-emerald-900 flex items-center justify-center border border-emerald-500/25 shadow-xs">
                    <span className="material-symbols-outlined text-[24px] text-emerald-700">shield</span>
                  </div>
                  <h3 className="font-manrope font-bold text-base text-slate-900">
                    Security & Audit
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed font-medium">
                    Inspect application compliance audit logs, track clinical record access, and audit authentication security events.
                  </p>
                </div>

                <Link
                  to="/admin/audit-logs"
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-900 border border-emerald-500/25 rounded-xl text-xs font-bold transition-all shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px] text-emerald-700">verified_user</span>
                  <span>Security Console</span>
                </Link>
              </div>
            </div>

            {/* Doctors Availability Preview */}
            <div className="vitalis-glass-card rounded-3xl p-5 sm:p-6 space-y-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h3 className="font-manrope font-bold text-base text-slate-900 flex items-center gap-2">
                  <span className="material-symbols-outlined text-[20px] text-teal-700">stethoscope</span>
                  Active Practitioner Roster
                </h3>
                <button
                  onClick={() => handleTabChange("doctors")}
                  className="text-xs font-bold text-teal-700 hover:text-teal-900 transition-colors"
                >
                  View Full Directory →
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {doctors.map((doc) => (
                  <AdminDoctorCard
                    key={doc.id}
                    doctor={doc}
                    onEdit={(d) => setEditingDoctor(d)}
                    onScheduleLeave={handleScheduleLeaveForDoctor}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: DOCTORS & SCHEDULES */}
        {activeTab === "doctors" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            {/* Search Bar & Stats Header */}
            <div className="vitalis-glass-card rounded-3xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
              <div className="relative flex-1">
                <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">
                  search
                </span>
                <input
                  type="text"
                  value={doctorSearch}
                  onChange={(e) => setDoctorSearch(e.target.value)}
                  placeholder="Search doctors by name, email, or specialization..."
                  className="w-full vitalis-glass-input rounded-xl pl-10 pr-8 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium"
                />
                {doctorSearch && (
                  <button
                    onClick={() => setDoctorSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs"
                  >
                    <span className="material-symbols-outlined text-[16px]">close</span>
                  </button>
                )}
              </div>

              <span className="text-xs font-bold text-slate-500 shrink-0">
                Showing {filteredDoctors.length} of {doctors.length} practitioners
              </span>
            </div>

            {/* Doctors Grid */}
            {filteredDoctors.length > 0 ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {filteredDoctors.map((doc) => (
                  <AdminDoctorCard
                    key={doc.id}
                    doctor={doc}
                    onEdit={(d) => setEditingDoctor(d)}
                    onScheduleLeave={handleScheduleLeaveForDoctor}
                  />
                ))}
              </div>
            ) : (
              <div className="vitalis-glass-card rounded-3xl p-10 text-center space-y-3 shadow-sm">
                <div className="w-16 h-16 rounded-2xl bg-white/50 text-slate-400 mx-auto flex items-center justify-center border border-white/80 shadow-xs">
                  <span className="material-symbols-outlined text-[32px]">search_off</span>
                </div>
                <h3 className="font-manrope font-bold text-base text-slate-900">
                  No doctors matching "{doctorSearch}"
                </h3>
                <p className="font-sans text-xs text-slate-500 max-w-sm mx-auto font-medium">
                  Try searching by different keywords or clear the search field.
                </p>
                <button
                  type="button"
                  onClick={() => setDoctorSearch("")}
                  className="text-xs font-bold text-teal-700 hover:underline"
                >
                  Clear Doctor Search
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: LEAVE MANAGEMENT */}
        {activeTab === "leaves" && (
          <div className="animate-in fade-in duration-200">
            <AdminLeaveSection
              doctors={doctors}
              preselectedDoctorId={leaveTargetDoctorId}
              onLeaveMarked={loadAllData}
              onLeaveRemoved={loadAllData}
            />
          </div>
        )}

        {/* TAB 4: APPOINTMENTS OVERSIGHT */}
        {activeTab === "appointments" && (
          <div className="space-y-6 animate-in fade-in duration-200">
            {/* Filter & Search Bar */}
            <div className="vitalis-glass-card rounded-3xl p-4 sm:p-5 space-y-4 shadow-sm">
              {/* Status Pills */}
              <div className="flex items-center gap-1.5 p-1 bg-white/40 backdrop-blur-md rounded-2xl border border-white/60 overflow-x-auto">
                {["ALL", "ACTIVE", "OVERDUE", "COMPLETED", "CANCELLED", "CANCELLED_BY_LEAVE"].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setApptStatusFilter(st)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                      apptStatusFilter === st
                        ? "bg-white text-teal-900 shadow-xs border border-white/90"
                        : "text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    <span>
                      {st === "ALL"
                        ? `All Visits (${appointments.length})`
                        : st === "ACTIVE"
                        ? "Active Queue"
                        : st === "OVERDUE"
                        ? "Overdue (Uncompleted)"
                        : st === "COMPLETED"
                        ? "Completed"
                        : st === "CANCELLED"
                        ? "Cancelled"
                        : "Cancelled (Leave)"}
                    </span>
                  </button>
                ))}
              </div>

              {/* Search, Doctor Dropdown & Date Picker Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                {/* Search */}
                <div className="sm:col-span-6 relative">
                  <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">
                    search
                  </span>
                  <input
                    type="text"
                    value={apptSearch}
                    onChange={(e) => setApptSearch(e.target.value)}
                    placeholder="Search by patient, doctor, email, symptoms..."
                    className="w-full vitalis-glass-input rounded-xl pl-10 pr-8 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium"
                  />
                  {apptSearch && (
                    <button
                      onClick={() => setApptSearch("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs"
                    >
                      <span className="material-symbols-outlined text-[16px]">close</span>
                    </button>
                  )}
                </div>

                {/* Doctor Filter */}
                <div className="sm:col-span-3">
                  <select
                    value={apptDoctorFilter}
                    onChange={(e) => setApptDoctorFilter(e.target.value)}
                    className="w-full vitalis-glass-input rounded-xl px-3 py-2 text-xs text-slate-900 outline-none font-semibold cursor-pointer"
                  >
                    <option value="ALL">All Practitioners</option>
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.user?.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Date Filter */}
                <div className="sm:col-span-3 relative">
                  <input
                    type="date"
                    value={apptDateFilter}
                    onChange={(e) => setApptDateFilter(e.target.value)}
                    className="w-full vitalis-glass-input rounded-xl px-3 py-2 text-xs text-slate-900 outline-none font-semibold"
                  />
                  {apptDateFilter && (
                    <button
                      onClick={() => setApptDateFilter("")}
                      className="absolute right-8 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs"
                      title="Clear date"
                    >
                      <span className="material-symbols-outlined text-[14px]">close</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Appointments Cards List */}
            {filteredAppointments.length > 0 ? (
              <div className="space-y-4">
                {filteredAppointments.map((appt) => (
                  <AdminAppointmentCard
                    key={appt.id}
                    appointment={appt}
                    onViewRecord={(a) => setViewingAppt(a)}
                    onReschedule={(a) => setReschedulingAppt(a)}
                    onCancel={(a) => setCancellingAppt(a)}
                  />
                ))}
              </div>
            ) : (
              <div className="vitalis-glass-card rounded-3xl p-10 text-center space-y-3 shadow-sm">
                <div className="w-16 h-16 rounded-2xl bg-white/50 text-slate-400 mx-auto flex items-center justify-center border border-white/80 shadow-xs">
                  <span className="material-symbols-outlined text-[32px]">event_busy</span>
                </div>
                <h3 className="font-manrope font-bold text-base text-slate-900">
                  No appointments found matching your filter criteria
                </h3>
                <p className="font-sans text-xs text-slate-500 max-w-sm mx-auto font-medium">
                  Try adjusting status filters, search terms, or date constraints.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setApptSearch("");
                    setApptDoctorFilter("ALL");
                    setApptStatusFilter("ALL");
                    setApptDateFilter("");
                  }}
                  className="text-xs font-bold text-teal-700 hover:underline mt-2 inline-block"
                >
                  Reset All Filters
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Modal: Create Doctor */}
      {creatingDoctor && (
        <AdminCreateDoctorModal
          onCreated={handleDoctorCreated}
          onClose={() => setCreatingDoctor(false)}
        />
      )}

      {/* Modal: Edit Doctor */}
      {editingDoctor && (
        <AdminEditDoctorModal
          doctor={editingDoctor}
          onSaved={handleDoctorSaved}
          onClose={() => setEditingDoctor(null)}
        />
      )}

      {/* Modal: View Appointment Record */}
      {viewingAppt && (
        <AdminViewAppointmentModal
          appointment={viewingAppt}
          onClose={() => setViewingAppt(null)}
        />
      )}

      {/* Modal: Reschedule Appointment */}
      {reschedulingAppt && (
        <AdminRescheduleModal
          appointment={reschedulingAppt}
          onRescheduled={(res) => {
            setSuccessToast(formatIntegrationSummary(res?.integrations, "patient").buildToast("Appointment rescheduled"));
            loadAllData();
          }}
          onClose={() => setReschedulingAppt(null)}
        />
      )}

      {/* Modal: Cancel Appointment */}
      {cancellingAppt && (
        <AdminCancelModal
          appointment={cancellingAppt}
          onCancelled={(res) => {
            setSuccessToast(formatIntegrationSummary(res?.integrations, "patient").buildToast("Appointment cancelled"));
            loadAllData();
          }}
          onClose={() => setCancellingAppt(null)}
        />
      )}
    </div>
  );
}
