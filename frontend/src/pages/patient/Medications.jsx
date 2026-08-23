import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { api, getUser } from "../../api";
import Header from "../../components/Header.jsx";
import MobileBottomNav from "../../components/MobileBottomNav.jsx";
import { formatDoctorName } from "../../utils/formatters";

export default function PatientMedications() {
  const user = getUser();

  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [calendarConnected, setCalendarConnected] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  function loadAppointments() {
    setLoading(true);
    setError("");
    api("/appointments/patient/mine")
      .then((data) => {
        setAppointments(Array.isArray(data) ? data : []);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }

  function checkCalendarStatus() {
    api("/calendar/status")
      .then((data) => setCalendarConnected(Boolean(data.connected)))
      .catch(() => setCalendarConnected(false));
  }

  useEffect(() => {
    loadAppointments();
    checkCalendarStatus();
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

  // Extract all medication items from completed visits
  const medications = [];

  appointments.forEach((appt) => {
    if (appt.status !== "COMPLETED") return;

    const doctorName = formatDoctorName(appt.doctor?.user?.name || "Doctor");
    const specialization = appt.doctor?.specialization || "General Practitioner";
    const datePrescribed = new Date(appt.slotStart).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });

    let prescList = [];
    if (Array.isArray(appt.prescription)) {
      prescList = appt.prescription;
    } else if (typeof appt.prescription === "string") {
      try {
        prescList = JSON.parse(appt.prescription);
      } catch {
        prescList = [];
      }
    }

    if (prescList.length > 0) {
      prescList.forEach((p, idx) => {
        if (!p || !p.drug) return;
        medications.push({
          id: `${appt.id}-rx-${idx}`,
          drug: p.drug,
          dose: p.dose || "",
          frequency: p.frequency || "Daily",
          days: p.days || 1,
          instructions: `${p.dose ? `${p.dose} • ` : ""}${p.frequency || "Daily"}${p.days ? ` for ${p.days} days` : ""}`,
          doctorName,
          specialization,
          datePrescribed,
          appointmentId: appt.id,
        });
      });
    } else if (appt.postVisitSummary?.medicationSchedule && Array.isArray(appt.postVisitSummary.medicationSchedule)) {
      appt.postVisitSummary.medicationSchedule.forEach((item, idx) => {
        if (!item || !item.drug) return;
        medications.push({
          id: `${appt.id}-sched-${idx}`,
          drug: item.drug,
          dose: "",
          frequency: "",
          days: 1,
          instructions: item.instructions || "As directed by physician",
          doctorName,
          specialization,
          datePrescribed,
          appointmentId: appt.id,
        });
      });
    }
  });

  const filteredMeds = medications.filter((m) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase().trim();
    return m.drug.toLowerCase().includes(q) || m.doctorName.toLowerCase().includes(q) || m.instructions.toLowerCase().includes(q);
  });

  return (
    <div className="min-h-screen bg-transparent text-slate-800 antialiased flex flex-col font-sans">
      {/* Vitalis Patient Navigation Header */}
      <Header
        user={user}
        calendarConnected={calendarConnected}
        onConnectCalendar={connectCalendar}
        activeTab="medications"
      />

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-10 pt-6 sm:pt-8 pb-24 md:pb-12">
        {/* Title Bar */}
        <div className="mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="font-manrope font-bold text-2xl sm:text-3xl text-slate-900 tracking-tight">
                My Medications
              </h1>
              <span className="text-xs font-bold text-teal-800 bg-teal-500/15 px-3 py-1 rounded-full border border-teal-500/25 shadow-xs">
                {medications.length} active
              </span>
            </div>
            <p className="font-sans text-xs sm:text-sm text-slate-600 mt-1.5 font-medium">
              Active prescription regimens, dosing schedules, and medication instructions from your consultations.
            </p>
          </div>

          <Link
            to="/patient/appointments"
            className="inline-flex items-center gap-2 px-4 py-2.5 vitalis-btn-secondary text-teal-800 rounded-xl text-xs sm:text-sm font-semibold shadow-xs self-start sm:self-auto"
          >
            <span className="material-symbols-outlined text-[18px] text-teal-600">calendar_month</span>
            <span>View Appointments</span>
          </Link>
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

        {/* Search and Stats Bar */}
        <div className="vitalis-glass-card rounded-2xl p-4 sm:p-5 mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
          <div className="relative flex-1">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-slate-400">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search medications by drug name or prescribing physician..."
              className="w-full vitalis-glass-input rounded-xl pl-9 pr-8 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            )}
          </div>

          <span className="text-xs font-bold text-slate-600 shrink-0">
            Showing {filteredMeds.length} of {medications.length} prescriptions
          </span>
        </div>

        {/* Medications Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-44 vitalis-glass-card rounded-2xl animate-pulse"></div>
            ))}
          </div>
        ) : filteredMeds.length > 0 ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredMeds.map((med) => (
                <div
                  key={med.id}
                  className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-5 space-y-4 transition-all flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-800 flex items-center justify-center border border-teal-500/25 flex-shrink-0 shadow-xs">
                        <span className="material-symbols-outlined text-[22px]">pill</span>
                      </div>
                      <span className="px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-teal-500/15 text-teal-900 border border-teal-500/25 shadow-xs">
                        Active Regimen
                      </span>
                    </div>

                    <div>
                      <h3 className="font-manrope font-bold text-base text-slate-900">
                        {med.drug}
                      </h3>
                      <p className="font-sans text-xs text-slate-600 mt-1 leading-relaxed font-medium">
                        {med.instructions}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-slate-200/60 space-y-1 text-xs text-slate-600">
                      <p className="font-medium text-slate-800">
                        Prescribed by: <span className="font-bold text-teal-800">{med.doctorName}</span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Date: {med.datePrescribed} · {med.specialization}
                      </p>
                    </div>
                  </div>

                  <div className="pt-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-teal-800">
                      <span className="material-symbols-outlined text-[15px] text-teal-600">verified</span>
                      <span>Physician Authorized</span>
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Clinical Safety Notice */}
            <div className="p-4 sm:p-5 vitalis-glass-card rounded-2xl flex items-start gap-3.5 text-xs text-slate-700 leading-relaxed shadow-sm">
              <span className="material-symbols-outlined text-teal-700 text-[22px] shrink-0 mt-0.5">
                health_and_safety
              </span>
              <div>
                <h4 className="font-manrope font-bold text-slate-900 text-sm">
                  Medication Guidance & Clinical Safety
                </h4>
                <p className="mt-1 font-medium">
                  Take prescribed medications strictly according to the dosage instructions provided by your practitioner. Do not adjust doses or stop taking medications prematurely without consulting your doctor. If you experience unexpected reactions, please contact clinic reception immediately.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="vitalis-glass-card rounded-3xl p-12 text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-teal-500/10 text-teal-700 border border-teal-500/20 mx-auto flex items-center justify-center shadow-xs">
              <span className="material-symbols-outlined text-[32px]">pill</span>
            </div>
            <h3 className="font-manrope font-bold text-base text-slate-900">
              {searchQuery ? `No medications matching "${searchQuery}"` : "No active medications"}
            </h3>
            <p className="font-sans text-xs text-slate-600 max-w-sm mx-auto font-medium">
              {searchQuery
                ? "Try searching by a different drug name or clear your search term."
                : "Prescriptions and dosage instructions provided during consultations will appear here."}
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="text-xs font-bold text-teal-700 hover:underline"
              >
                Clear Search
              </button>
            )}
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav />
    </div>
  );
}
