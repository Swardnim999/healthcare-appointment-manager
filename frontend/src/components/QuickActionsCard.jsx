import { Link } from "react-router-dom";

export default function QuickActionsCard() {
  function scrollToSection(id) {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth" });
    }
  }

  return (
    <section className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-6 transition-all">
      <h3 className="font-manrope font-bold text-lg text-slate-900 mb-4">Quick Actions</h3>
      <div className="flex flex-col gap-3">
        {/* Book New Appointment */}
        <Link
          to="/patient/book"
          className="w-full h-12 vitalis-btn-primary rounded-xl flex items-center justify-center gap-2.5 shadow-sm text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-teal-500/40"
        >
          <span className="material-symbols-outlined text-[20px]">add_circle</span>
          <span>Book New Appointment</span>
        </Link>

        {/* My Appointments */}
        <Link
          to="/patient/appointments"
          className="w-full h-12 vitalis-btn-secondary rounded-xl flex items-center justify-center gap-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-teal-500/40"
        >
          <span className="material-symbols-outlined text-[20px] text-sky-600">calendar_today</span>
          <span>My Appointments</span>
        </Link>

        {/* Medications */}
        <Link
          to="/patient/medications"
          className="w-full h-12 vitalis-btn-secondary rounded-xl flex items-center justify-center gap-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-teal-500/40"
        >
          <span className="material-symbols-outlined text-[20px] text-teal-600">medication</span>
          <span>Medications</span>
        </Link>
      </div>
    </section>
  );
}
