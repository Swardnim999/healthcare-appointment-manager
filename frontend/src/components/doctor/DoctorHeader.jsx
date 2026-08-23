import { useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { logout } from "../../api";
import { formatDoctorName, getDoctorInitials } from "../../utils/formatters";
import NotificationCenter from "../NotificationCenter.jsx";

export default function DoctorHeader({ user, doctorProfile, calendarConnected, onConnectCalendar, activeTab, onTabChange }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [profileOpen, setProfileOpen] = useState(false);

  function handleLogout() {
    logout();
    navigate("/login");
  }

  const currentTab = activeTab || (
    location.pathname === "/doctor/schedule"
      ? "schedule"
      : location.search.includes("tab=completed")
      ? "completed"
      : "queue"
  );

  function handleNav(tab) {
    if (tab === "schedule") {
      navigate("/doctor/schedule");
      if (onTabChange) onTabChange("schedule");
    } else if (tab === "completed") {
      navigate("/doctor?tab=completed");
      if (onTabChange) onTabChange("completed");
    } else {
      navigate("/doctor");
      if (onTabChange) onTabChange("queue");
    }
  }

  const doctorName = formatDoctorName(user?.name || "Doctor");
  const initials = getDoctorInitials(user?.name || "Doctor");
  const specialization = doctorProfile?.specialization || "Clinical Specialist";

  return (
    <header className="sticky top-0 z-40 w-full vitalis-glass-header">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between">
        {/* Left: Brand & Clinical Navigation */}
        <div className="flex items-center gap-4 sm:gap-6">
          <Link to="/doctor" className="flex items-center gap-2.5 group focus:outline-none focus:ring-2 focus:ring-teal-500/40 rounded-xl p-1">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 via-sky-600 to-teal-500 flex items-center justify-center text-white shadow-sm transition-transform group-hover:scale-105 border border-white/40">
              <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: "'FILL' 1" }}>
                stethoscope
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-manrope font-extrabold text-lg sm:text-xl text-slate-900 tracking-tight leading-tight">
                Vitalis Health
              </span>
              <span className="text-[10px] font-bold text-teal-700 uppercase tracking-wider -mt-0.5">
                Clinical Workspace
              </span>
            </div>
          </Link>

          <div className="hidden md:block h-6 w-px bg-slate-300/60 mx-1"></div>

          <nav className="hidden md:flex items-center gap-1.5 lg:gap-2" aria-label="Doctor Navigation">
            <button
              onClick={() => handleNav("queue")}
              className={`px-3 py-1.5 rounded-xl font-sans text-xs sm:text-sm font-medium transition-all ${
                currentTab === "queue" || currentTab === "dashboard" || currentTab === "today"
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              Patient Queue
            </button>
            <button
              onClick={() => handleNav("completed")}
              className={`px-3 py-1.5 rounded-xl font-sans text-xs sm:text-sm font-medium transition-all ${
                currentTab === "completed"
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              Completed Visits
            </button>
            <button
              onClick={() => handleNav("schedule")}
              className={`px-3 py-1.5 rounded-xl font-sans text-xs sm:text-sm font-medium transition-all ${
                currentTab === "schedule"
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              My Schedule
            </button>
          </nav>
        </div>

        {/* Right: Calendar Status, Specialization Tag & Profile */}
        <div className="flex items-center gap-3 sm:gap-4">
          {/* Specialization chip - informational only */}
          <div className="hidden xl:flex items-center gap-1.5 px-3 py-1 bg-white/70 text-teal-900 rounded-full border border-white/90 text-xs font-semibold backdrop-blur-md shadow-xs cursor-default select-none">
            <span className="material-symbols-outlined text-[16px] text-teal-600">medical_services</span>
            <span>{specialization}</span>
          </div>

          {/* Google Calendar Status Pill / Action */}
          {calendarConnected ? (
            <div
              className="hidden lg:flex items-center gap-2 bg-white/70 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/90 text-xs text-teal-800 font-medium shadow-xs"
              title="Google Calendar is connected and synchronizing clinic appointments."
            >
              <span className="material-symbols-outlined text-teal-600 text-[18px]" style={{ fontVariationSettings: "'FILL' 1" }}>
                cloud_sync
              </span>
              <span>Calendar Synced</span>
            </div>
          ) : (
            <button
              onClick={onConnectCalendar}
              className="hidden sm:inline-flex items-center gap-1.5 text-xs bg-white/70 hover:bg-white/90 text-teal-800 px-3 py-1.5 rounded-full border border-white/90 hover:border-teal-300 font-medium transition-all shadow-xs backdrop-blur-md focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              title="Connect your Google Calendar to sync patient visits"
            >
              <span className="material-symbols-outlined text-[16px] text-teal-600">calendar_today</span>
              <span>Connect Google Calendar</span>
            </button>
          )}

          {/* In-app Notification Center */}
          <NotificationCenter />

          {/* User Profile Avatar with Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setProfileOpen(!profileOpen)}
              className="flex items-center gap-2 p-1 rounded-full hover:bg-white/60 transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              aria-label="Doctor Profile Menu"
              aria-expanded={profileOpen}
            >
              <div className="w-9 h-9 rounded-full bg-teal-500/15 text-teal-800 border border-teal-500/30 flex items-center justify-center font-manrope font-bold text-xs shadow-xs">
                {initials}
              </div>
              <span className="hidden md:inline text-xs font-bold text-slate-800">
                {doctorName}
              </span>
              <span className="material-symbols-outlined text-slate-500 text-[18px]">
                arrow_drop_down
              </span>
            </button>

            {/* Profile Dropdown */}
            {profileOpen && (
              <div
                className="absolute right-0 mt-2 w-64 vitalis-glass-modal rounded-2xl py-2 z-50 animate-in fade-in slide-in-from-top-2 duration-150"
                role="menu"
              >
                <div className="px-4 py-2.5 border-b border-slate-200/60">
                  <p className="font-manrope font-bold text-sm text-slate-900">{doctorName}</p>
                  <p className="font-sans text-xs text-slate-600 truncate">{user?.email}</p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className="inline-block text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 bg-teal-500/15 text-teal-800 rounded-md border border-teal-500/20">
                      {specialization}
                    </span>
                    <span className="inline-block text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 bg-sky-500/15 text-sky-800 rounded-md border border-sky-500/20">
                      MD / DOCTOR
                    </span>
                  </div>
                </div>

                {/* Mobile Navigation Links */}
                <div className="p-2 border-b border-slate-200/60 md:hidden space-y-1">
                  <button
                    onClick={() => {
                      setProfileOpen(false);
                      handleNav("queue");
                    }}
                    className={`w-full text-left px-3 py-2 text-xs rounded-xl transition-colors flex items-center gap-2 ${
                      currentTab === "queue" || currentTab === "dashboard" || currentTab === "today"
                        ? "bg-teal-600/10 text-teal-800 font-bold"
                        : "text-slate-700 hover:bg-white/80"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[16px] text-teal-600">pending_actions</span>
                    Patient Queue
                  </button>
                  <button
                    onClick={() => {
                      setProfileOpen(false);
                      handleNav("completed");
                    }}
                    className={`w-full text-left px-3 py-2 text-xs rounded-xl transition-colors flex items-center gap-2 ${
                      currentTab === "completed"
                        ? "bg-teal-600/10 text-teal-800 font-bold"
                        : "text-slate-700 hover:bg-white/80"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[16px] text-teal-600">task_alt</span>
                    Completed Visits
                  </button>
                  <button
                    onClick={() => {
                      setProfileOpen(false);
                      handleNav("schedule");
                    }}
                    className={`w-full text-left px-3 py-2 text-xs rounded-xl transition-colors flex items-center gap-2 ${
                      currentTab === "schedule"
                        ? "bg-teal-600/10 text-teal-800 font-bold"
                        : "text-slate-700 hover:bg-white/80"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[16px] text-teal-600">timer</span>
                    My Schedule
                  </button>
                </div>

                <div className="p-2 space-y-1">
                  {!calendarConnected && (
                    <button
                      onClick={() => {
                        setProfileOpen(false);
                        onConnectCalendar();
                      }}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-white/80 hover:text-teal-900 rounded-xl transition-colors flex items-center gap-2 font-medium"
                    >
                      <span className="material-symbols-outlined text-[16px] text-sky-600">cloud_sync</span>
                      Connect Google Calendar
                    </button>
                  )}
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
