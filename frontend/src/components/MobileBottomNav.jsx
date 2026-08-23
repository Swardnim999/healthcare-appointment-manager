import { Link, useLocation } from "react-router-dom";

export default function MobileBottomNav() {
  const location = useLocation();
  const currentPath = location.pathname;

  const isDashboard = currentPath === "/patient";
  const isAppointments = currentPath === "/patient/appointments";
  const isHistory = currentPath === "/patient/medical-history";
  const isMedications = currentPath === "/patient/medications";
  const isProfile = currentPath === "/patient/profile";

  return (
    <nav
      className="md:hidden fixed bottom-0 left-0 w-full z-40 vitalis-glass-header flex justify-around items-center h-16 px-1 shadow-[0_-4px_20px_rgba(15,23,42,0.06)]"
      aria-label="Mobile Navigation"
    >
      <Link
        to="/patient"
        className={`flex flex-col items-center justify-center w-full h-full py-1 transition-colors ${
          isDashboard ? "text-teal-800 font-bold" : "text-slate-500 hover:text-teal-800"
        }`}
      >
        <span
          className="material-symbols-outlined text-[20px]"
          style={isDashboard ? { fontVariationSettings: "'FILL' 1" } : undefined}
        >
          dashboard
        </span>
        <span className="font-sans text-[10px] mt-0.5">Home</span>
      </Link>

      <Link
        to="/patient/appointments"
        className={`flex flex-col items-center justify-center w-full h-full py-1 transition-colors ${
          isAppointments ? "text-teal-800 font-bold" : "text-slate-500 hover:text-teal-800"
        }`}
      >
        <span
          className="material-symbols-outlined text-[20px]"
          style={isAppointments ? { fontVariationSettings: "'FILL' 1" } : undefined}
        >
          event
        </span>
        <span className="font-sans text-[10px] mt-0.5">Appts</span>
      </Link>

      <Link
        to="/patient/medical-history"
        className={`flex flex-col items-center justify-center w-full h-full py-1 transition-colors ${
          isHistory ? "text-teal-800 font-bold" : "text-slate-500 hover:text-teal-800"
        }`}
      >
        <span
          className="material-symbols-outlined text-[20px]"
          style={isHistory ? { fontVariationSettings: "'FILL' 1" } : undefined}
        >
          history_edu
        </span>
        <span className="font-sans text-[10px] mt-0.5">History</span>
      </Link>

      <Link
        to="/patient/medications"
        className={`flex flex-col items-center justify-center w-full h-full py-1 transition-colors ${
          isMedications ? "text-teal-800 font-bold" : "text-slate-500 hover:text-teal-800"
        }`}
      >
        <span
          className="material-symbols-outlined text-[20px]"
          style={isMedications ? { fontVariationSettings: "'FILL' 1" } : undefined}
        >
          medication
        </span>
        <span className="font-sans text-[10px] mt-0.5">Meds</span>
      </Link>

      <Link
        to="/patient/profile"
        className={`flex flex-col items-center justify-center w-full h-full py-1 transition-colors ${
          isProfile ? "text-teal-800 font-bold" : "text-slate-500 hover:text-teal-800"
        }`}
      >
        <span
          className="material-symbols-outlined text-[20px]"
          style={isProfile ? { fontVariationSettings: "'FILL' 1" } : undefined}
        >
          person
        </span>
        <span className="font-sans text-[10px] mt-0.5">Profile</span>
      </Link>
    </nav>
  );
}
