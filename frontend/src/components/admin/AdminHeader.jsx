import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { logout } from "../../api";
import NotificationCenter from "../NotificationCenter.jsx";

export default function AdminHeader({ user, activeTab = "overview", onTabChange }) {
  const navigate = useNavigate();
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  function handleLogout() {
    logout();
    navigate("/login");
  }

  function handleNav(tab) {
    if (tab === "audit") {
      navigate("/admin/audit-logs");
      setMobileMenuOpen(false);
      return;
    }
    if (onTabChange) {
      onTabChange(tab);
    } else {
      navigate(tab === "overview" ? "/admin" : `/admin?tab=${tab}`);
    }
    setMobileMenuOpen(false);
  }

  const adminName = user?.name || "Clinic Administrator";
  const adminEmail = user?.email || "admin@clinic.test";

  return (
    <header className="sticky top-0 z-40 w-full vitalis-glass-header">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between">
        {/* Left: Vitalis Brand & Admin Navigation */}
        <div className="flex items-center gap-4 sm:gap-6">
          <Link to="/admin" className="flex items-center gap-2.5 group focus:outline-none focus:ring-2 focus:ring-teal-500/40 rounded-xl p-1">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 via-sky-600 to-teal-500 flex items-center justify-center text-white shadow-sm transition-transform group-hover:scale-105 border border-white/40">
              <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: "'FILL' 1" }}>
                local_hospital
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-manrope font-extrabold text-lg sm:text-xl text-slate-900 tracking-tight leading-tight">
                Vitalis Health
              </span>
              <span className="text-[10px] font-bold text-teal-700 uppercase tracking-wider -mt-0.5">
                Clinic Administration
              </span>
            </div>
          </Link>

          <div className="hidden md:block h-6 w-px bg-slate-300/60 mx-1"></div>

          <nav className="hidden md:flex items-center gap-1.5 lg:gap-2" aria-label="Admin Navigation">
            <button
              onClick={() => handleNav("overview")}
              className={`px-3 py-1.5 rounded-xl font-sans text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5 ${
                activeTab === "overview"
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              <span className="material-symbols-outlined text-[16px] text-teal-600">insights</span>
              <span>Overview</span>
            </button>

            <button
              onClick={() => handleNav("doctors")}
              className={`px-3 py-1.5 rounded-xl font-sans text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5 ${
                activeTab === "doctors"
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              <span className="material-symbols-outlined text-[16px] text-teal-600">medical_services</span>
              <span>Doctors & Schedules</span>
            </button>

            <button
              onClick={() => handleNav("leaves")}
              className={`px-3 py-1.5 rounded-xl font-sans text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5 ${
                activeTab === "leaves"
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              <span className="material-symbols-outlined text-[16px] text-teal-600">event_busy</span>
              <span>Leave Management</span>
            </button>

            <button
              onClick={() => handleNav("appointments")}
              className={`px-3 py-1.5 rounded-xl font-sans text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5 ${
                activeTab === "appointments"
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              <span className="material-symbols-outlined text-[16px] text-teal-600">calendar_month</span>
              <span>All Appointments</span>
            </button>

            <button
              onClick={() => handleNav("audit")}
              className={`px-3 py-1.5 rounded-xl font-sans text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5 ${
                activeTab === "audit"
                  ? "bg-teal-600/10 text-teal-800 font-bold border border-teal-500/20 shadow-xs"
                  : "text-slate-600 hover:text-teal-800 hover:bg-white/60"
              }`}
            >
              <span className="material-symbols-outlined text-[16px] text-teal-600">shield</span>
              <span>Security & Audit</span>
            </button>
          </nav>
        </div>

        {/* Right: Role Chip, Notification Center & Admin Profile */}
        <div className="flex items-center gap-3 sm:gap-4">
          {/* Admin Role Chip */}
          <div className="hidden sm:flex items-center gap-1.5 px-3 py-1 bg-white/70 text-teal-900 rounded-full border border-white/90 text-xs font-semibold backdrop-blur-md shadow-xs select-none">
            <span className="material-symbols-outlined text-[16px] text-teal-600">admin_panel_settings</span>
            <span>Admin Workspace</span>
          </div>

          {/* In-app Notification Center */}
          <NotificationCenter />

          {/* Profile Dropdown */}
          <div className="relative">
            <button
              onClick={() => setProfileOpen(!profileOpen)}
              className="flex items-center gap-2.5 p-1 rounded-full hover:bg-white/60 transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              aria-expanded={profileOpen}
              aria-label="User menu"
            >
              <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-blue-600 to-teal-600 text-white flex items-center justify-center font-manrope font-bold text-xs shadow-xs border border-white/40">
                AD
              </div>
              <span className="hidden lg:block font-manrope font-bold text-xs text-slate-800">
                {adminName}
              </span>
              <span className="material-symbols-outlined text-[18px] text-slate-500 hidden lg:block">
                expand_more
              </span>
            </button>

            {profileOpen && (
              <div
                className="absolute right-0 mt-2 w-64 vitalis-glass-modal rounded-2xl py-2 z-50 animate-in fade-in slide-in-from-top-2 duration-150"
                role="menu"
              >
                <div className="px-4 py-2.5 border-b border-slate-200/60">
                  <p className="font-manrope font-bold text-sm text-slate-900">{adminName}</p>
                  <p className="font-sans text-xs text-slate-600 truncate">{adminEmail}</p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className="inline-block text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 bg-teal-500/15 text-teal-800 rounded-md border border-teal-500/20">
                      SYSTEM ADMIN
                    </span>
                    <span className="inline-block text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 bg-sky-500/15 text-sky-800 rounded-md border border-sky-500/20">
                      VITALIS CLINIC
                    </span>
                  </div>
                </div>

                <div className="p-2 space-y-1">
                  <button
                    onClick={() => {
                      setProfileOpen(false);
                      handleNav("audit");
                    }}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-white/80 hover:text-teal-900 rounded-xl transition-colors flex items-center gap-2 font-medium"
                    role="menuitem"
                  >
                    <span className="material-symbols-outlined text-[16px] text-teal-600">shield</span>
                    <span>Security & Audit Center</span>
                  </button>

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

          {/* Mobile Menu Button */}
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-2 text-slate-600 hover:text-teal-800 rounded-xl hover:bg-white/60 transition-colors"
            aria-label="Toggle navigation menu"
          >
            <span className="material-symbols-outlined text-[24px]">
              {mobileMenuOpen ? "close" : "menu"}
            </span>
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-slate-200/60 vitalis-glass-header px-4 py-3 space-y-1.5 animate-in slide-in-from-top-2 duration-150">
          <button
            onClick={() => handleNav("overview")}
            className={`w-full text-left px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 ${
              activeTab === "overview"
                ? "bg-teal-600/10 text-teal-800 font-bold"
                : "text-slate-700 hover:bg-white/80"
            }`}
          >
            <span className="material-symbols-outlined text-[18px] text-teal-600">insights</span>
            <span>Clinic Overview</span>
          </button>

          <button
            onClick={() => handleNav("doctors")}
            className={`w-full text-left px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 ${
              activeTab === "doctors"
                ? "bg-teal-600/10 text-teal-800 font-bold"
                : "text-slate-700 hover:bg-white/80"
            }`}
          >
            <span className="material-symbols-outlined text-[18px] text-teal-600">medical_services</span>
            <span>Doctors & Schedules</span>
          </button>

          <button
            onClick={() => handleNav("leaves")}
            className={`w-full text-left px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 ${
              activeTab === "leaves"
                ? "bg-teal-600/10 text-teal-800 font-bold"
                : "text-slate-700 hover:bg-white/80"
            }`}
          >
            <span className="material-symbols-outlined text-[18px] text-teal-600">event_busy</span>
            <span>Leave Management</span>
          </button>

          <button
            onClick={() => handleNav("appointments")}
            className={`w-full text-left px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 ${
              activeTab === "appointments"
                ? "bg-teal-600/10 text-teal-800 font-bold"
                : "text-slate-700 hover:bg-white/80"
            }`}
          >
            <span className="material-symbols-outlined text-[18px] text-teal-600">calendar_month</span>
            <span>All Appointments</span>
          </button>

          <button
            onClick={() => handleNav("audit")}
            className={`w-full text-left px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 ${
              activeTab === "audit"
                ? "bg-teal-600/10 text-teal-800 font-bold"
                : "text-slate-700 hover:bg-white/80"
            }`}
          >
            <span className="material-symbols-outlined text-[18px] text-teal-600">shield</span>
            <span>Security & Audit</span>
          </button>
        </div>
      )}
    </header>
  );
}
