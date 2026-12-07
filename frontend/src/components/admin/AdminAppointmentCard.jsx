import {
  CLINIC_TIMEZONE_LABEL,
  formatClinicDate,
  formatClinicTime,
  formatDoctorName,
  getDoctorInitials,
} from "../../utils/formatters";
import { getAiUrgencyInfo, classifyAppointmentTemporal } from "../../utils/clinicalHelpers";

export default function AdminAppointmentCard({
  appointment,
  onViewRecord,
  onReschedule,
  onCancel,
}) {
  if (!appointment) return null;

  const {
    id,
    patient,
    doctor,
    slotStart,
    slotEnd,
    status,
    urgency,
    symptomText,
    preVisitSummary,
    postVisitSummary,
    clinicalNotes,
    prescription,
  } = appointment;

  const formattedDate = formatClinicDate(slotStart);
  const formattedTime = `${formatClinicTime(slotStart)} (${CLINIC_TIMEZONE_LABEL})`;

  const patientInitials = patient?.name
    ? patient.name
        .split(" ")
        .map((n) => n[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "PT";

  const doctorName = formatDoctorName(doctor?.user?.name || "Doctor");
  const doctorInitials = getDoctorInitials(doctor?.user?.name || "Doctor");
  const specialization = doctor?.specialization || "General Medicine";

  // Honest AI urgency classification (never invents fallback LOW/MEDIUM)
  const urgencyInfo = getAiUrgencyInfo(appointment);

  // Status badge styling (distinguishes Upcoming vs Ongoing vs Overdue BOOKED visits)
  const temporalState = classifyAppointmentTemporal(appointment);
  let statusBadge = {
    label: "Upcoming",
    bgClass: "bg-sky-500/15 text-sky-900 border-sky-500/25",
    icon: "event_available",
  };
  if (temporalState === "ONGOING") {
    statusBadge = {
      label: "Ongoing",
      bgClass: "bg-teal-500/15 text-teal-900 border-teal-500/25",
      icon: "play_circle",
    };
  } else if (temporalState === "OVERDUE") {
    statusBadge = {
      label: "Overdue (Uncompleted)",
      bgClass: "bg-amber-500/15 text-amber-900 border-amber-500/25",
      icon: "schedule",
    };
  } else if (status === "COMPLETED") {
    statusBadge = {
      label: "Completed",
      bgClass: "bg-emerald-500/15 text-emerald-900 border-emerald-500/25",
      icon: "task_alt",
    };
  } else if (status === "CANCELLED") {
    statusBadge = {
      label: "Cancelled",
      bgClass: "bg-red-500/15 text-red-900 border-red-500/25",
      icon: "event_busy",
    };
  } else if (status === "CANCELLED_BY_LEAVE") {
    statusBadge = {
      label: "Cancelled (Leave)",
      bgClass: "bg-purple-500/15 text-purple-950 border-purple-500/25",
      icon: "event_busy",
    };
  }

  const chiefComplaint = preVisitSummary?.chiefComplaint || symptomText || "Routine consultation";

  return (
    <div className="vitalis-glass-card rounded-3xl p-5 sm:p-6 transition-all shadow-sm space-y-4">
      {/* Top Header: Patient + Doctor + Status Pill */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/60">
        {/* Patient Info */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-extrabold text-xs shrink-0 shadow-xs">
            {patientInitials}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-manrope font-bold text-sm sm:text-base text-slate-900">
                {patient?.name}
              </span>
              <span className="text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 bg-teal-500/15 text-teal-900 rounded-md border border-teal-500/25">
                Patient
              </span>
            </div>
            <p className="font-sans text-xs text-slate-500 font-medium">{patient?.email}</p>
          </div>
        </div>

        {/* Doctor Info & Status */}
        <div className="flex items-center gap-2.5 self-start sm:self-auto flex-wrap">
          <div className="flex items-center gap-1.5 px-3 py-1 bg-white/50 border border-white/80 text-slate-800 rounded-xl text-xs font-bold shadow-xs">
            <span className="material-symbols-outlined text-[16px] text-teal-700">stethoscope</span>
            <span>{doctorName}</span>
            <span className="text-[10px] text-slate-500 font-normal">({specialization})</span>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold border shadow-xs ${statusBadge.bgClass}`}
          >
            <span className="material-symbols-outlined text-[15px]">{statusBadge.icon}</span>
            <span>{statusBadge.label}</span>
          </span>
        </div>
      </div>

      {/* Middle Row: Date/Time + AI-Assessed Urgency + Complaint Preview */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
        <div className="md:col-span-4 flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-white/50 text-teal-800 flex items-center justify-center border border-white/80 shrink-0 shadow-xs">
            <span className="material-symbols-outlined text-[20px] text-teal-700">calendar_today</span>
          </div>
          <div>
            <p className="font-manrope font-bold text-xs sm:text-sm text-slate-900">{formattedDate}</p>
            <p className="font-sans text-xs text-teal-700 font-bold">{formattedTime}</p>
          </div>
        </div>

        <div className="md:col-span-8 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex-1">
            <p className="text-xs text-slate-600 line-clamp-2 font-medium">
              <strong className="text-slate-900">Chief Complaint:</strong> {chiefComplaint}
            </p>
          </div>

          <div className="shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold border shadow-xs ${urgencyInfo.badgeClass}`}
              title={urgencyInfo.fullLabel}
            >
              <span className="material-symbols-outlined text-[14px]">
                {urgencyInfo.isAssessed ? "bolt" : "pending"}
              </span>
              <span>{urgencyInfo.shortLabel}</span>
            </span>
          </div>
        </div>
      </div>

      {/* Bottom Actions Bar */}
      <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200/60 flex-wrap">
        <button
          type="button"
          onClick={() => onViewRecord && onViewRecord(appointment)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-teal-900 vitalis-btn-secondary rounded-xl transition-all shadow-xs"
        >
          <span className="material-symbols-outlined text-[16px] text-teal-700">visibility</span>
          <span>View Record</span>
        </button>

        {status === "BOOKED" && (
          <>
            <button
              type="button"
              onClick={() => onReschedule && onReschedule(appointment)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-700 hover:text-slate-900 bg-white/50 border border-white/80 hover:bg-white/70 rounded-xl transition-all shadow-xs"
            >
              <span className="material-symbols-outlined text-[16px] text-teal-700">schedule</span>
              <span>Reschedule</span>
            </button>

            <button
              type="button"
              onClick={() => onCancel && onCancel(appointment)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-500/15 border border-red-500/25 bg-white/50 rounded-xl transition-all shadow-xs"
            >
              <span className="material-symbols-outlined text-[16px] text-red-600">cancel</span>
              <span>Cancel</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
