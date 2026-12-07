import { useState, useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";
import { api, getUser, logout } from "../../api";
import Header from "../../components/Header.jsx";
import MobileBottomNav from "../../components/MobileBottomNav.jsx";
import { extractClassifiedMedications, splitBookedAppointments } from "../../utils/clinicalHelpers";

export default function PatientProfile() {
  const navigate = useNavigate();
  const user = getUser();

  const [calendarConnected, setCalendarConnected] = useState(false);
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    Promise.allSettled([
      api("/calendar/status"),
      api("/appointments/patient/mine"),
    ])
      .then(([calRes, apptsRes]) => {
        if (calRes.status === "fulfilled") {
          setCalendarConnected(Boolean(calRes.value?.connected));
        }
        if (apptsRes.status === "fulfilled") {
          setAppointments(Array.isArray(apptsRes.value) ? apptsRes.value : []);
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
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

  function handleLogout() {
    setSigningOut(true);
    logout();
    navigate("/login");
  }

  const patientInitials = user?.name
    ? user.name
        .split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "PT";

  const totalAppts = appointments.length;
  const completedAppts = appointments.filter((a) => a.status === "COMPLETED").length;
  const { activeUpcoming, overdue } = splitBookedAppointments(appointments);
  const upcomingAppts = activeUpcoming.length;
  const overdueAppts = overdue.length;

  // Active prescriptions count (excludes expired/ended regimens)
  const prescriptionCount = extractClassifiedMedications(appointments).active.length;

  return (
    <div className="min-h-screen bg-transparent text-slate-800 antialiased flex flex-col font-sans">
      {/* Vitalis Patient Navigation Header */}
      <Header
        user={user}
        calendarConnected={calendarConnected}
        onConnectCalendar={connectCalendar}
        activeTab="profile"
      />

      {/* Main Content */}
      <main className="flex-1 max-w-[1080px] w-full mx-auto px-4 sm:px-6 lg:px-10 pt-6 sm:pt-8 pb-24 md:pb-12">
        {/* Title Bar */}
        <div className="mb-8">
          <h1 className="font-manrope font-bold text-2xl sm:text-3xl text-slate-900 tracking-tight">
            My Profile
          </h1>
          <p className="font-sans text-xs sm:text-sm text-slate-600 mt-1.5 font-medium">
            Manage your patient account information, clinic activity, and calendar synchronization.
          </p>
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

        <div className="space-y-6">
          {/* Card 1: Identity & Primary Info Card */}
          <div className="vitalis-glass-card rounded-3xl p-6 sm:p-8 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 pb-6 border-b border-slate-200/60">
              <div className="flex items-center gap-5">
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-3xl bg-gradient-to-tr from-blue-600/20 via-sky-600/20 to-teal-500/20 text-teal-900 border border-teal-500/30 flex items-center justify-center font-manrope font-extrabold text-2xl sm:text-3xl shadow-sm flex-shrink-0">
                  {patientInitials}
                </div>
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="font-manrope font-bold text-xl sm:text-2xl text-slate-900">
                      {user?.name || "Patient"}
                    </h2>
                    <span className="px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-teal-500/15 text-teal-900 border border-teal-500/25 shadow-xs">
                      Verified Patient
                    </span>
                  </div>
                  <p className="font-sans text-xs sm:text-sm text-slate-600 mt-1 font-medium">
                    {user?.email || "patient@clinic.test"}
                  </p>
                  <p className="font-sans text-xs text-slate-500 mt-0.5">
                    Vitalis Health Integrated Patient Portal
                  </p>
                </div>
              </div>

              <Link
                to="/patient/book"
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 vitalis-btn-primary rounded-xl text-xs sm:text-sm font-semibold shadow-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40 self-start sm:self-auto"
              >
                <span className="material-symbols-outlined text-[18px]">add_circle</span>
                <span>Book Appointment</span>
              </Link>
            </div>

            {/* Quick Stats Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-6">
              <div className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 shadow-xs">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  Total Bookings
                </span>
                <p className="font-manrope font-extrabold text-xl sm:text-2xl text-slate-900 mt-1">
                  {totalAppts}
                </p>
              </div>

              <div className="p-4 bg-sky-500/10 backdrop-blur-md rounded-2xl border border-sky-500/20 shadow-xs">
                <span className="text-[11px] font-bold uppercase tracking-wider text-sky-800 block">
                  Upcoming Visits
                </span>
                <p className="font-manrope font-extrabold text-xl sm:text-2xl text-sky-900 mt-1">
                  {upcomingAppts}
                </p>
                {overdueAppts > 0 && (
                  <span className="text-[10px] font-semibold text-amber-800 block mt-0.5">
                    {overdueAppts} past uncompleted
                  </span>
                )}
              </div>

              <div className="p-4 bg-emerald-500/10 backdrop-blur-md rounded-2xl border border-emerald-500/20 shadow-xs">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 block">
                  Completed Visits
                </span>
                <p className="font-manrope font-extrabold text-xl sm:text-2xl text-emerald-900 mt-1">
                  {completedAppts}
                </p>
              </div>

              <div className="p-4 bg-teal-500/10 backdrop-blur-md rounded-2xl border border-teal-500/20 shadow-xs">
                <span className="text-[11px] font-bold uppercase tracking-wider text-teal-800 block">
                  Active Prescriptions
                </span>
                <p className="font-manrope font-extrabold text-xl sm:text-2xl text-teal-900 mt-1">
                  {prescriptionCount}
                </p>
              </div>
            </div>
          </div>

          {/* Card 2: Account Details & Role Permissions */}
          <div className="vitalis-glass-card rounded-3xl p-6 sm:p-8 space-y-5 shadow-sm">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-200/60">
              <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-800 flex items-center justify-center border border-teal-500/25 shrink-0 shadow-xs">
                <span className="material-symbols-outlined text-[22px]">badge</span>
              </div>
              <div>
                <h3 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
                  Account & Authorization Details
                </h3>
                <p className="font-sans text-xs text-slate-600 font-medium">
                  Patient account attributes registered in clinic records
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 space-y-1 shadow-xs">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  Patient Full Name
                </span>
                <p className="font-bold text-sm text-slate-900">{user?.name}</p>
              </div>

              <div className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 space-y-1 shadow-xs">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  Primary Email Address
                </span>
                <p className="font-bold text-sm text-slate-900 font-mono">{user?.email}</p>
              </div>

              <div className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 space-y-1 shadow-xs">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  Account Role
                </span>
                <p className="font-bold text-sm text-teal-800">{user?.role || "PATIENT"}</p>
              </div>

              <div className="p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 space-y-1 shadow-xs">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  Access Portal
                </span>
                <p className="font-bold text-sm text-slate-900">Vitalis Health Patient Portal</p>
              </div>
            </div>
          </div>

          {/* Card 3: Google Calendar Integration */}
          <div className="vitalis-glass-card rounded-3xl p-6 sm:p-8 space-y-5 shadow-sm">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-200/60">
              <div className="w-10 h-10 rounded-2xl bg-sky-500/15 text-sky-800 flex items-center justify-center border border-sky-500/25 shrink-0 shadow-xs">
                <span className="material-symbols-outlined text-[22px]">cloud_sync</span>
              </div>
              <div>
                <h3 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
                  Google Calendar Synchronization
                </h3>
                <p className="font-sans text-xs text-slate-600 font-medium">
                  Automated appointment syncing and calendar schedule updates
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-white/50 backdrop-blur-md rounded-2xl border border-white/80 shadow-xs">
              <div className="space-y-1 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">
                    Calendar Connection Status:
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border shadow-xs ${
                      calendarConnected
                        ? "bg-emerald-500/15 text-emerald-800 border-emerald-500/25"
                        : "bg-amber-500/15 text-amber-900 border-amber-500/25"
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                    {calendarConnected ? "Connected & Active" : "Not Connected"}
                  </span>
                </div>
                <p className="text-slate-600 leading-relaxed font-medium">
                  {calendarConnected
                    ? "Your clinic bookings, rescheduled appointments, and cancellations automatically synchronize with your Google Calendar."
                    : "Connect your Google account to automatically receive appointment invitations and updates in your Google Calendar."}
                </p>
              </div>

              {!calendarConnected && (
                <button
                  type="button"
                  onClick={connectCalendar}
                  className="inline-flex items-center gap-2 px-5 py-2.5 vitalis-btn-primary rounded-xl text-xs sm:text-sm font-semibold shadow-sm shrink-0"
                >
                  <span className="material-symbols-outlined text-[18px]">cloud_sync</span>
                  <span>Connect Google Calendar</span>
                </button>
              )}
            </div>
          </div>

          {/* Card 4: Account Security & Sign Out */}
          <div className="vitalis-glass-card rounded-3xl p-6 sm:p-8 space-y-5 shadow-sm">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-200/60">
              <div className="w-10 h-10 rounded-2xl bg-slate-200/70 text-slate-700 flex items-center justify-center border border-slate-300 shrink-0 shadow-xs">
                <span className="material-symbols-outlined text-[22px]">security</span>
              </div>
              <div>
                <h3 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
                  Account Security
                </h3>
                <p className="font-sans text-xs text-slate-600 font-medium">
                  Session protection and sign out
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
              <div className="text-xs text-slate-600 leading-relaxed max-w-md font-medium">
                <p className="font-bold text-slate-900">Active Session Protected</p>
                <p className="mt-0.5">
                  Your session is securely protected. For your security, sign out when using a shared device.
                </p>
              </div>

              <button
                type="button"
                onClick={handleLogout}
                disabled={signingOut}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-red-500/10 hover:bg-red-500/20 text-red-700 border border-red-500/25 rounded-xl font-sans text-xs sm:text-sm font-bold transition-all focus:outline-none focus:ring-2 focus:ring-red-500/40 self-start sm:self-auto shadow-xs"
              >
                <span className="material-symbols-outlined text-[18px]">logout</span>
                <span>Sign Out of Vitalis Health</span>
              </button>
            </div>
          </div>
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav />
    </div>
  );
}
