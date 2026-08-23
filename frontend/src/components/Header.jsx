import { useState, useEffect, useRef } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { logout } from "../api";
import NotificationCenter from "./NotificationCenter.jsx";

export default function Header({ user, calendarConnected, onConnectCalendar, activeTab = "" }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [profileOpen, setProfileOpen] = useState(false);

  const profileRef = useRef(null);

  function handleLogout() {
    logout();
    navigate("/login");
  }

  // Handle outside clicks and Escape key for popovers
  useEffect(() => {
    function handleClickOutside(event) {
      if (profileRef.current && !profileRef.current.contains(event.target)) {
        setProfileOpen(false);
      }
    }

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setProfileOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const isAppointments = activeTab === "appointments" || location.pathname === "/patient/appointments";
  const isDashboard = (activeTab === "dashboard" || location.pathname === "/patient") && !isAppointments;
  const isHistory = activeTab === "history" || location.pathname === "/patient/medical-history";
  const isMedications = activeTab === "medications" || location.pathname === "/patient/medications";
  const isProfile = activeTab === "profile" || location.pathname === "/patient/profile";

  // Get user initials (e.g., "Alexander Hayes" -> "AH")
  const initials = user?.name
    ? user.name
        .split(" ")
        .map((p) => p[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "PT";

  return (
    <header className="sticky top-0 z-40 w-full vitalis-glass-header">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between">
        {/* Left: Brand & Desktop Nav Links */}
        <div className="flex items-center gap-4 sm:gap-6">
          <Link to="/patient" className="flex items-center gap-2.5 group focus:outline-none focus:ring-2 focus:ring-teal-500/40 rounded-xl p-1">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 via-sky-600 to-teal-500 flex items-center justify-center text-white shadow-sm transition-transform group-hover:scale-105 border border-white/40">
              <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: "'FILL' 1" }}>
                health_and_safety
              </span>
            </div>
            <span className="font-manrope font-extrabold text-lg sm:text-xl text-slate-900 tracking-tight">
              Vitalis Health
            </span>
          </Link>

          <div className="hidden md:block h-5 w-px bg-slate-300/60 mx-1"></div>

          <nav className="hidden md:flex items-center gap-1.5 lg:gap-2" aria-label="Patient Navigation">
            <Link
              to="/patient"
              className={`font-sans text-xs sm:text-sm px-3 py-1.5 rounded-xl transition-all ${
                isDashboard
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 font-medium hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              Dashboard
            </Link>

            <Link
              to="/patient/appointments"
              className={`font-sans text-xs sm:text-sm px-3 py-1.5 rounded-xl transition-all ${
                isAppointments
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 font-medium hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              Appointments
            </Link>

            <Link
              to="/patient/medical-history"
              className={`font-sans text-xs sm:text-sm px-3 py-1.5 rounded-xl transition-all ${
                isHistory
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 font-medium hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              Medical History
            </Link>

            <Link
              to="/patient/medications"
              className={`font-sans text-xs sm:text-sm px-3 py-1.5 rounded-xl transition-all ${
                isMedications
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 font-medium hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              Medications
            </Link>

            <Link
              to="/patient/profile"
              className={`font-sans text-xs sm:text-sm px-3 py-1.5 rounded-xl transition-all ${
                isProfile
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 font-medium hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              Profile
            </Link>
          </nav>
        </div>

        {/* Right: Calendar Status, Notifications & Profile Avatar */}
        <div className="flex items-center gap-3 sm:gap-4">
          {/* Google Calendar Status Pill / Action */}
          {calendarConnected ? (
            <div
              className="hidden lg:flex items-center gap-2 bg-white/70 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/90 text-xs text-teal-800 font-medium shadow-xs"
              title="Google Calendar is connected and synchronizing appointment events."
            >
              <span className="material-symbols-outlined text-teal-600 text-[18px]" style={{ fontVariationSettings: "'FILL' 1" }}>
                cloud_sync
              </span>
              <span>Google Calendar Connected</span>
            </div>
          ) : (
            <button
              onClick={onConnectCalendar}
              className="hidden sm:inline-flex items-center gap-1.5 text-xs bg-white/70 hover:bg-white/90 text-teal-800 px-3 py-1.5 rounded-full border border-white/90 hover:border-teal-300 font-medium transition-all shadow-xs backdrop-blur-md focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              title="Connect your Google Calendar to sync clinic visits"
            >
              <span className="material-symbols-outlined text-[16px] text-teal-600">calendar_today</span>
              <span>Connect Google Calendar</span>
            </button>
          )}

          {/* In-app Notification Center */}
          <NotificationCenter />

          {/* User Profile Avatar with Dropdown */}
          <div className="relative" ref={profileRef}>
            <button
              type="button"
              onClick={() => {
                setProfileOpen(!profileOpen);
              }}
              className="w-9 h-9 rounded-full bg-teal-500/15 text-teal-800 border border-teal-500/30 flex items-center justify-center font-manrope font-bold text-xs hover:ring-2 hover:ring-teal-500/30 transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40 shadow-xs"
              aria-label="User Profile Menu"
              aria-expanded={profileOpen}
            >
              {initials}
            </button>

            {/* Profile Dropdown */}
            {profileOpen && (
              <div
                className="absolute right-0 mt-2 w-64 vitalis-glass-modal rounded-2xl py-2 z-50 animate-in fade-in slide-in-from-top-2 duration-150"
                role="menu"
              >
                <div className="px-4 py-2.5 border-b border-slate-200/60">
                  <p className="font-manrope font-bold text-sm text-slate-900">{user?.name || "Patient"}</p>
                  <p className="font-sans text-xs text-slate-600 truncate">{user?.email || "patient@clinic.test"}</p>
                  <span className="inline-block mt-1.5 text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 bg-teal-500/15 text-teal-800 rounded-md border border-teal-500/20">
                    {user?.role || "PATIENT"}
                  </span>
                </div>

                <div className="p-2 space-y-1">
                  <Link
                    to="/patient/profile"
                    onClick={() => setProfileOpen(false)}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-white/80 hover:text-teal-900 rounded-xl transition-colors flex items-center gap-2 font-medium"
                    role="menuitem"
                  >
                    <span className="material-symbols-outlined text-[16px] text-teal-600">person</span>
                    My Profile
                  </Link>

                  <Link
                    to="/patient/appointments"
                    onClick={() => setProfileOpen(false)}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-white/80 hover:text-teal-900 rounded-xl transition-colors flex items-center gap-2 font-medium"
                    role="menuitem"
                  >
                    <span className="material-symbols-outlined text-[16px] text-teal-600">calendar_month</span>
                    My Appointments
                  </Link>

                  <Link
                    to="/patient/medical-history"
                    onClick={() => setProfileOpen(false)}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-white/80 hover:text-teal-900 rounded-xl transition-colors flex items-center gap-2 font-medium"
                    role="menuitem"
                  >
                    <span className="material-symbols-outlined text-[16px] text-teal-600">history_edu</span>
                    Medical History
                  </Link>

                  <Link
                    to="/patient/medications"
                    onClick={() => setProfileOpen(false)}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-white/80 hover:text-teal-900 rounded-xl transition-colors flex items-center gap-2 font-medium"
                    role="menuitem"
                  >
                    <span className="material-symbols-outlined text-[16px] text-teal-600">medication</span>
                    My Medications
                  </Link>

                  {!calendarConnected && (
                    <button
                      onClick={() => {
                        setProfileOpen(false);
                        onConnectCalendar();
                      }}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-white/80 hover:text-teal-900 rounded-xl transition-colors flex items-center gap-2"
                    >
                      <span className="material-symbols-outlined text-[16px] text-sky-600">cloud_sync</span>
                      Connect Google Calendar
                    </button>
                  )}

                  <div className="my-1 border-t border-slate-200/60"></div>

                  <button
                    onClick={handleLogout}
                    className="w-full text-left px-3 py-2 text-xs text-red-600 hover:bg-red-50/80 rounded-xl transition-colors flex items-center gap-2 font-semibold"
                    role="menuitem"
                  >
                    <span className="material-symbols-outlined text-[16px]">logout</span>
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
