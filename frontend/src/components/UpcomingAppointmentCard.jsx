import { Link } from "react-router-dom";
import {
  CLINIC_TIMEZONE_LABEL,
  formatClinicDate,
  formatClinicTime,
  formatDoctorName,
  getDoctorInitials,
} from "../utils/formatters";
import { classifyAppointmentTemporal } from "../utils/clinicalHelpers";

export default function UpcomingAppointmentCard({ appointment, onReschedule, onCancel, loading }) {
  if (loading) {
    return (
      <section className="vitalis-glass-card rounded-2xl p-6 animate-pulse">
        <div className="flex justify-between items-start mb-6">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-full bg-white/60"></div>
            <div className="space-y-2">
              <div className="h-5 w-44 bg-white/60 rounded"></div>
              <div className="h-4 w-28 bg-white/60 rounded"></div>
            </div>
          </div>
          <div className="h-6 w-20 bg-white/60 rounded-full"></div>
        </div>
        <div className="h-20 bg-white/60 rounded-xl mb-6"></div>
        <div className="flex gap-4">
          <div className="h-11 w-36 bg-white/60 rounded-xl"></div>
          <div className="h-11 w-28 bg-white/60 rounded-xl"></div>
        </div>
      </section>
    );
  }

  if (!appointment) {
    return (
      <section className="vitalis-glass-card rounded-2xl p-6 text-center sm:text-left">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-teal-500/15 text-teal-800 border border-teal-500/20 flex items-center justify-center shadow-xs">
              <span className="material-symbols-outlined text-[24px]">calendar_month</span>
            </div>
            <div>
              <h2 className="font-manrope font-bold text-lg text-slate-900">No Upcoming Appointments</h2>
              <p className="font-sans text-xs sm:text-sm text-slate-600">
                You have no pending visits scheduled at this time.
              </p>
            </div>
          </div>
          <Link
            to="/patient/book"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 h-11 vitalis-btn-primary rounded-xl text-sm font-semibold shadow-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
          >
            <span className="material-symbols-outlined text-[18px]">add_circle</span>
            Book Appointment
          </Link>
        </div>
      </section>
    );
  }

  const doctorName = formatDoctorName(appointment.doctor?.user?.name);
  const specialization = appointment.doctor?.specialization || "General Consultation";
  const formattedDate = formatClinicDate(appointment.slotStart, {
    month: "short",
    day: "numeric",
  });
  const formattedTime = `${formatClinicTime(appointment.slotStart, {
    hour: "numeric",
    minute: "2-digit",
  })} (${CLINIC_TIMEZONE_LABEL})`;

  const doctorInitials = getDoctorInitials(appointment.doctor?.user?.name);
  const temporalState = classifyAppointmentTemporal(appointment);
  const isOngoing = temporalState === "ONGOING";

  return (
    <section className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-6 transition-all">
      {/* Header with Title and Confirmed Badge */}
      <div className="flex flex-wrap justify-between items-start gap-2 mb-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-teal-500/15 text-teal-800 border border-teal-500/20 flex items-center justify-center flex-shrink-0 shadow-xs">
            <span className="material-symbols-outlined text-[22px]">calendar_month</span>
          </div>
          <div>
            <h2 className="font-manrope font-bold text-lg sm:text-xl text-slate-900">
              {isOngoing ? "Ongoing Appointment" : "Upcoming Appointment"}
            </h2>
            <p className="font-sans text-xs sm:text-sm text-slate-600 font-medium">{specialization}</p>
          </div>
        </div>
        <span className="bg-teal-500/15 text-teal-900 font-sans font-bold text-xs px-3 py-1 rounded-full border border-teal-500/25 flex items-center gap-1.5 shadow-xs">
          <span className="w-1.5 h-1.5 rounded-full bg-teal-600 animate-pulse"></span>
          {isOngoing ? "In Progress" : "Confirmed"}
        </span>
      </div>

      {/* Doctor & Details Box */}
      <div className="flex flex-col sm:flex-row gap-4 sm:items-center bg-white/50 backdrop-blur-md p-4 rounded-xl border border-white/80 mb-6 shadow-xs">
        <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-blue-600/15 via-sky-600/15 to-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-extrabold text-base flex-shrink-0 shadow-xs">
          {doctorInitials}
        </div>
        <div className="flex-1">
          <p className="font-manrope font-bold text-base text-slate-900">{doctorName}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-1.5 text-slate-600 text-xs sm:text-sm">
            <div className="flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[16px] text-sky-600">schedule</span>
              <span className="font-semibold text-slate-800">{formattedDate} at {formattedTime}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[16px] text-teal-600">domain</span>
              <span>Clinic Consultation</span>
            </div>
          </div>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-col sm:flex-row gap-3">
        <button
          type="button"
          onClick={() => onReschedule(appointment)}
          className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-6 h-11 vitalis-btn-primary rounded-xl text-sm font-semibold shadow-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
        >
          <span className="material-symbols-outlined text-[18px]">edit_calendar</span>
          Reschedule
        </button>
        <button
          type="button"
          onClick={() => onCancel(appointment)}
          className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-6 h-11 bg-white/70 hover:bg-red-50/80 border border-white/90 hover:border-red-200 text-slate-700 hover:text-red-700 font-sans text-sm font-semibold rounded-xl transition-all shadow-xs backdrop-blur-md focus:outline-none focus:ring-2 focus:ring-red-500/30 active:scale-[0.99]"
        >
          <span className="material-symbols-outlined text-[18px]">cancel</span>
          Cancel
        </button>
      </div>
    </section>
  );
}
