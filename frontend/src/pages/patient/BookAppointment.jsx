import { useEffect, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { api, getUser } from "../../api";
import Header from "../../components/Header.jsx";
import MobileBottomNav from "../../components/MobileBottomNav.jsx";
import {
  CLINIC_TIMEZONE_LABEL,
  formatClinicTime,
  formatDoctorName,
  getClinicTodayDateStr,
  getDoctorInitials,
  syncClinicTimezone,
} from "../../utils/formatters";
import {
  getAiUrgencyInfo,
  formatIntegrationSummary,
  getHoldRemainingSeconds,
  formatHoldCountdown,
} from "../../utils/clinicalHelpers";

const STEPS = { SEARCH: 0, SLOTS: 1, SYMPTOMS: 2, DONE: 3 };

export default function BookAppointment() {
  const user = getUser();
  const [step, setStep] = useState(STEPS.SEARCH);
  const [specialization, setSpecialization] = useState("");
  const [doctors, setDoctors] = useState([]);
  const [selectedDoctor, setSelectedDoctor] = useState(null);
  const [date, setDate] = useState(() => getClinicTodayDateStr());
  const [slots, setSlots] = useState([]);
  const [heldAppointment, setHeldAppointment] = useState(null);
  const [symptomText, setSymptomText] = useState("");
  const [preVisitSummary, setPreVisitSummary] = useState(null);
  const [bookingIntegrations, setBookingIntegrations] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [calendarConnected, setCalendarConnected] = useState(false);
  const [holdNowMs, setHoldNowMs] = useState(() => Date.now());
  const navigate = useNavigate();

  const remainingHoldSeconds =
    step === STEPS.SYMPTOMS && heldAppointment?.holdExpiresAt
      ? getHoldRemainingSeconds(heldAppointment.holdExpiresAt, holdNowMs)
      : 0;
  const isHoldExpired =
    step === STEPS.SYMPTOMS && (!heldAppointment?.holdExpiresAt || remainingHoldSeconds <= 0);

  useEffect(() => {
    if (step !== STEPS.SYMPTOMS || !heldAppointment?.holdExpiresAt) {
      return undefined;
    }

    setHoldNowMs(Date.now());
    const intervalId = setInterval(() => {
      const now = Date.now();
      setHoldNowMs(now);
      if (getHoldRemainingSeconds(heldAppointment.holdExpiresAt, now) <= 0) {
        clearInterval(intervalId);
      }
    }, 1000);

    return () => clearInterval(intervalId);
  }, [step, heldAppointment?.holdExpiresAt]);

  async function searchDoctors(e) {
    e?.preventDefault();
    try {
      const data = await api(`/doctors${specialization ? `?specialization=${encodeURIComponent(specialization)}` : ""}`);
      setDoctors(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message);
    }
  }

  function checkCalendarStatus() {
    api("/calendar/status")
      .then((data) => setCalendarConnected(Boolean(data.connected)))
      .catch(() => setCalendarConnected(false));
  }

  useEffect(() => {
    searchDoctors();
    checkCalendarStatus();
  }, []);

  async function connectCalendar() {
    try {
      const data = await api("/calendar/oauth/url");
      if (data.url) window.location.href = data.url;
    } catch (err) {
      setError(err.message || "Failed to initiate Google Calendar connection");
    }
  }

  async function loadSlots(doctor) {
    setSelectedDoctor(doctor);
    setError("");
    try {
      const data = await api(`/doctors/${doctor.id}/slots?date=${date}`);
      syncClinicTimezone(data?.clinicTimezone);
      setSlots(data.slots || []);
      setStep(STEPS.SLOTS);
    } catch (err) {
      setError(err.message);
    }
  }

  async function reloadSlotsForDate(newDate) {
    setDate(newDate);
    if (selectedDoctor) {
      try {
        const data = await api(`/doctors/${selectedDoctor.id}/slots?date=${newDate}`);
        syncClinicTimezone(data?.clinicTimezone);
        setSlots(data.slots || []);
      } catch (err) {
        setError(err.message);
      }
    }
  }

  async function holdSlot(slotIso) {
    setError("");
    setLoading(true);
    try {
      const data = await api("/appointments/hold", {
        method: "POST",
        body: { doctorId: selectedDoctor.id, slotStart: slotIso },
      });
      setHeldAppointment({ id: data.appointmentId, slotStart: slotIso, holdExpiresAt: data.holdExpiresAt });
      setHoldNowMs(Date.now());
      setStep(STEPS.SYMPTOMS);
    } catch (err) {
      setError(err.message);
      loadSlots(selectedDoctor);
    } finally {
      setLoading(false);
    }
  }

  function handleSelectAnotherSlot() {
    setError("");
    setHeldAppointment(null);
    setStep(STEPS.SLOTS);
    reloadSlotsForDate(date);
  }

  async function confirmBooking(e) {
    e.preventDefault();
    if (isHoldExpired) {
      setError("Your slot reservation has expired. Your entered symptom notes are preserved—please select another open slot.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const data = await api(`/appointments/${heldAppointment.id}/confirm`, {
        method: "POST",
        body: { symptomText },
      });
      setPreVisitSummary(data.preVisitSummary);
      setBookingIntegrations(data.integrations || null);
      setStep(STEPS.DONE);
    } catch (err) {
      if (err.status === 410) {
        setHoldNowMs(Date.now());
      }
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-transparent text-slate-800 antialiased flex flex-col font-sans">
      <Header
        user={user}
        calendarConnected={calendarConnected}
        onConnectCalendar={connectCalendar}
        activeTab="book"
      />

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-8 pb-24 md:pb-12">
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="font-manrope font-bold text-2xl sm:text-3xl text-slate-900 tracking-tight">Book an Appointment</h1>
            <p className="font-sans text-xs sm:text-sm text-slate-600 mt-1 font-medium">
              Find a specialist and schedule a convenient time slot.
            </p>
          </div>
          <Link
            to="/patient"
            className="self-start sm:self-auto text-xs sm:text-sm text-slate-600 hover:text-teal-800 font-bold flex items-center gap-1.5 px-3 py-1.5 vitalis-btn-secondary rounded-xl shadow-xs"
          >
            <span className="material-symbols-outlined text-[16px] text-teal-600">arrow_back</span>
            Back to Dashboard
          </Link>
        </div>

        {error && (
          <div className="bg-red-500/15 text-red-800 text-xs sm:text-sm p-4 rounded-2xl border border-red-500/25 mb-6 flex items-start gap-2 font-medium shadow-xs">
            <span className="material-symbols-outlined text-[18px] text-red-600">error</span>
            <span>{error}</span>
          </div>
        )}

        {step === STEPS.SEARCH && (
          <div className="vitalis-glass-card rounded-3xl p-6 sm:p-8 shadow-sm">
            <form onSubmit={searchDoctors} className="flex gap-2.5 mb-6">
              <input
                className="min-w-0 flex-1 vitalis-glass-input rounded-xl px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/30 transition-colors font-medium"
                placeholder="Search by specialization (e.g. Cardiology, Neurology)"
                value={specialization}
                onChange={(e) => setSpecialization(e.target.value)}
              />
              <button
                type="submit"
                className="vitalis-btn-primary font-sans text-sm font-bold rounded-xl px-6 shadow-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              >
                Search
              </button>
            </form>

            <div className="space-y-3">
              {doctors.map((d) => (
                <div
                  key={d.id}
                  className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all shadow-xs"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-2xl bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-extrabold text-sm shadow-xs">
                      {getDoctorInitials(d.user?.name)}
                    </div>
                    <div>
                      <p className="font-manrope font-bold text-sm text-slate-900">{formatDoctorName(d.user?.name)}</p>
                      <p className="font-sans text-xs text-slate-600 font-medium">{d.specialization}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => loadSlots(d)}
                    className="inline-flex items-center justify-center gap-1.5 text-teal-900 font-sans text-xs sm:text-sm font-bold vitalis-btn-secondary px-4 py-2.5 rounded-xl shadow-xs"
                  >
                    <span>View available slots</span>
                    <span className="material-symbols-outlined text-[16px] text-teal-700">arrow_forward</span>
                  </button>
                </div>
              ))}
              {doctors.length === 0 && (
                <div className="text-center py-8 text-slate-500 text-sm font-medium">
                  No doctors found matching your criteria.
                </div>
              )}
            </div>
          </div>
        )}

        {step === STEPS.SLOTS && (
          <div className="vitalis-glass-card rounded-3xl p-6 sm:p-8 shadow-sm">
            <div className="flex items-center gap-3.5 mb-5 pb-5 border-b border-slate-200/60">
              <div className="w-12 h-12 rounded-2xl bg-teal-500/15 text-teal-900 border border-teal-500/25 flex items-center justify-center font-manrope font-extrabold text-sm shadow-xs">
                {getDoctorInitials(selectedDoctor.user?.name)}
              </div>
              <div>
                <p className="font-manrope font-bold text-base text-slate-900">{formatDoctorName(selectedDoctor.user?.name)}</p>
                <p className="font-sans text-xs text-slate-600 font-medium">{selectedDoctor.specialization}</p>
              </div>
            </div>

            <div className="mb-5">
              <label className="block font-manrope font-bold text-xs text-slate-800 uppercase tracking-wider mb-2">
                Select Date
              </label>
              <input
                type="date"
                min={getClinicTodayDateStr()}
                value={date}
                onChange={(e) => reloadSlotsForDate(e.target.value)}
                className="w-full sm:w-auto vitalis-glass-input rounded-xl px-4 py-2.5 text-sm text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </div>

            <div>
              <label className="block font-manrope font-bold text-xs text-slate-800 uppercase tracking-wider mb-2.5">
                Available Time Slots ({CLINIC_TIMEZONE_LABEL})
              </label>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                {slots.map((s) => (
                  <button
                    key={s}
                    disabled={loading}
                    onClick={() => holdSlot(s)}
                    className="p-3 bg-white/60 hover:bg-gradient-to-r hover:from-blue-600 hover:via-sky-600 hover:to-teal-600 hover:text-white border border-white/90 hover:border-transparent rounded-xl text-xs font-bold text-slate-800 transition-all shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-500/40 active:scale-[0.98]"
                  >
                    {formatClinicTime(s, { hour: "2-digit", minute: "2-digit" })}
                  </button>
                ))}
                {slots.length === 0 && (
                  <p className="text-slate-500 text-xs sm:text-sm col-span-3 sm:col-span-4 py-6 text-center bg-white/40 rounded-2xl border border-white/60 font-medium">
                    No open slots on this date. Please pick another date.
                  </p>
                )}
              </div>
            </div>

            <div className="mt-6 pt-5 border-t border-slate-200/60 flex justify-between">
              <button
                onClick={() => setStep(STEPS.SEARCH)}
                className="text-xs sm:text-sm text-slate-600 hover:text-teal-800 font-bold flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[16px] text-teal-600">arrow_back</span>
                Change Doctor
              </button>
            </div>
          </div>
        )}

        {step === STEPS.SYMPTOMS && (
          <div className="vitalis-glass-card rounded-3xl p-6 sm:p-8 shadow-sm">
            {isHoldExpired ? (
              <div
                role="alert"
                className="bg-rose-500/15 text-rose-950 text-xs sm:text-sm p-4 rounded-2xl border border-rose-500/30 mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-medium shadow-xs"
              >
                <div className="flex items-start gap-2.5">
                  <span className="material-symbols-outlined text-[20px] text-rose-700 shrink-0 mt-0.5">timer_off</span>
                  <div>
                    <p className="font-bold text-rose-950">Slot reservation expired (00:00)</p>
                    <p className="text-xs text-rose-900 mt-0.5">
                      Your entered symptoms are preserved below. Select another open slot to reserve and confirm.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSelectAnotherSlot}
                  className="self-start sm:self-auto shrink-0 px-3.5 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-xl text-xs font-bold shadow-xs transition-colors"
                >
                  Select Another Slot
                </button>
              </div>
            ) : (
              <div className="bg-amber-500/15 text-amber-950 text-xs sm:text-sm p-4 rounded-2xl border border-amber-500/25 mb-5 flex items-center justify-between gap-3 font-medium shadow-xs">
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-[20px] text-amber-700 shrink-0">timer</span>
                  <span>Your slot is temporarily held. Describe your symptoms before the hold expires.</span>
                </div>
                <span
                  aria-live="polite"
                  className={`font-mono font-extrabold text-xs sm:text-sm px-2.5 py-1 rounded-lg border shrink-0 ${
                    remainingHoldSeconds <= 60
                      ? "bg-rose-100 text-rose-950 border-rose-300"
                      : "bg-white/80 text-amber-950 border-amber-300"
                  }`}
                >
                  {formatHoldCountdown(remainingHoldSeconds)}
                </span>
              </div>
            )}

            <form onSubmit={confirmBooking} className="space-y-4">
              <div>
                <label className="block font-manrope font-bold text-xs text-slate-800 uppercase tracking-wider mb-2">
                  Reason for Visit / Symptoms Description
                </label>
                <textarea
                  className="w-full vitalis-glass-input rounded-2xl p-4 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/30 h-36 font-medium leading-relaxed"
                  placeholder="Describe your symptoms in detail (e.g. onset, severity, triggers)..."
                  value={symptomText}
                  onChange={(e) => setSymptomText(e.target.value)}
                  required
                />
              </div>

              <div className="flex justify-between items-center pt-2 gap-3">
                <button
                  type="button"
                  onClick={handleSelectAnotherSlot}
                  className="text-xs sm:text-sm text-slate-600 hover:text-teal-800 font-bold flex items-center gap-1"
                >
                  ← {isHoldExpired ? "Select another slot" : "Back to slots"}
                </button>
                <button
                  disabled={loading || isHoldExpired}
                  className="vitalis-btn-primary disabled:opacity-50 font-sans text-sm font-bold rounded-xl px-6 py-2.5 shadow-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                >
                  {loading
                    ? "Confirming & Analyzing..."
                    : isHoldExpired
                    ? "Reservation Expired"
                    : "Confirm Appointment"}
                </button>
              </div>
            </form>
          </div>
        )}

        {step === STEPS.DONE && (
          <div className="vitalis-glass-card rounded-3xl p-6 sm:p-8 shadow-sm text-center sm:text-left">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 text-emerald-700 border border-emerald-500/25 flex items-center justify-center mb-4 sm:mx-0 mx-auto shadow-xs">
              <span className="material-symbols-outlined text-[32px]">check_circle</span>
            </div>
            <h2 className="font-manrope font-bold text-xl sm:text-2xl text-slate-900 mb-1">
              Appointment Confirmed!
            </h2>
            <p className="font-sans text-xs sm:text-sm text-slate-600 mb-4 font-medium">
              Your appointment is confirmed in Vitalis Health.
            </p>
            {(() => {
              const summary = formatIntegrationSummary(bookingIntegrations, "patient");
              return (
                <div className="mb-6 p-3.5 rounded-2xl bg-white/60 border border-white/80 text-left text-xs space-y-1.5 text-slate-700 shadow-xs">
                  <p>
                    <strong className="text-slate-900">Email Notice:</strong> {summary.email.text}
                  </p>
                  <p>
                    <strong className="text-slate-900">Calendar Sync:</strong> {summary.calendar.text}
                  </p>
                </div>
              );
            })()}

            {preVisitSummary && (() => {
              const urgencyInfo = getAiUrgencyInfo({ preVisitSummary });
              const questions = Array.isArray(preVisitSummary.suggestedQuestions) ? preVisitSummary.suggestedQuestions : [];
              return (
                <div className="vitalis-glass-card rounded-2xl p-5 text-left border border-white/90 text-xs sm:text-sm space-y-2.5 mb-6 shadow-xs">
                  <div className="flex items-center gap-2 text-teal-900 font-manrope font-bold text-xs uppercase tracking-wider">
                    <span className="material-symbols-outlined text-[18px] text-teal-700">
                      {urgencyInfo.isAssessed ? "smart_toy" : "assignment"}
                    </span>
                    <span>
                      {urgencyInfo.isAssessed ? "AI Pre-Visit Assessment" : "Standard Pre-Visit Intake Details"}
                    </span>
                  </div>
                  <p className="text-slate-800">
                    <strong className="text-slate-900">Intake Priority:</strong>{" "}
                    <span className={`inline-block px-2.5 py-0.5 rounded-full font-bold text-xs border ${urgencyInfo.badgeClass}`}>
                      {urgencyInfo.isAssessed ? urgencyInfo.fullLabel : urgencyInfo.fullLabel}
                    </span>
                  </p>
                  <p className="text-slate-800 font-medium">
                    <strong className="text-slate-900">Reported Symptoms / Chief Complaint:</strong> {preVisitSummary.chiefComplaint}
                  </p>
                  {questions.length > 0 && (
                    <div className="pt-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block mb-1">
                        {preVisitSummary._aiFailed ? "Standard Intake Questions" : "AI-Suggested Discussion Questions"}
                      </span>
                      <ul className="list-disc list-inside space-y-0.5 text-xs text-slate-700">
                        {questions.map((q, idx) => (
                          <li key={idx}>{q}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {urgencyInfo.isAssessed ? (
                    <p className="text-[11px] text-slate-500 pt-1 italic font-medium">
                      Based on the symptoms you provided. This is an AI-assisted assessment, not a diagnosis.
                    </p>
                  ) : (
                    <p className="text-amber-900 text-xs bg-amber-500/15 p-2.5 rounded-xl border border-amber-500/25 font-medium">
                      AI assessment unavailable — clinician review required. Standard intake details have been recorded for your doctor.
                    </p>
                  )}
                </div>
              );
            })()}

            <button
              onClick={() => navigate("/patient")}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 vitalis-btn-primary font-sans text-sm font-bold rounded-xl shadow-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
            >
              <span>Return to Dashboard</span>
              <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
            </button>
          </div>
        )}
      </main>

      <MobileBottomNav />
    </div>
  );
}
