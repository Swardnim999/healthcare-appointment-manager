import { useEffect } from "react";
import { Routes, Route, Navigate, useNavigate, useLocation } from "react-router-dom";
import {
  getValidSession,
  logout,
  SESSION_EXPIRED_MESSAGE,
  setSessionExpiredHandler,
  setSessionExpiredMessage,
} from "./api";

import Login from "./pages/Login.jsx";
import Register from "./pages/Register.jsx";
import VerifyEmail from "./pages/VerifyEmail.jsx";
import PatientDashboard from "./pages/patient/Dashboard.jsx";
import PatientAppointments from "./pages/patient/Appointments.jsx";
import PatientMedicalHistory from "./pages/patient/MedicalHistory.jsx";
import PatientMedications from "./pages/patient/Medications.jsx";
import PatientProfile from "./pages/patient/Profile.jsx";
import BookAppointment from "./pages/patient/BookAppointment.jsx";
import DoctorDashboard from "./pages/doctor/Dashboard.jsx";
import DoctorSchedule from "./pages/doctor/Schedule.jsx";
import ConsultationWorkspace from "./pages/doctor/ConsultationWorkspace.jsx";
import AdminDashboard from "./pages/admin/Dashboard.jsx";
import AdminAuditCenter from "./pages/admin/AuditCenter.jsx";

function Protected({ role, children }) {
  const session = getValidSession();
  if (!session.valid) {
    if (session.expired) {
      setSessionExpiredMessage(SESSION_EXPIRED_MESSAGE);
    }
    return <Navigate to="/login" state={session.expired ? { sessionExpired: true } : undefined} replace />;
  }
  if (role && session.user.role !== role) return <Navigate to="/" replace />;
  return children;
}

function Nav() {
  const session = getValidSession();
  const navigate = useNavigate();
  if (!session.valid || !session.user) return null;
  const { user } = session;
  // Patient, Doctor, and Admin routes use specialized VITALIS Health headers
  if (user.role === "PATIENT" || user.role === "DOCTOR" || user.role === "ADMIN") return null;
  return (
    <nav className="bg-brand-700 text-white px-6 py-3 flex justify-between items-center">
      <div className="font-semibold">🏥 Clinic Manager</div>
      <div className="flex items-center gap-4 text-sm">
        <span className="opacity-80">{user.name} · {user.role}</span>
        <button
          className="bg-brand-600 hover:bg-brand-500 px-3 py-1 rounded"
          onClick={() => { logout(); navigate("/login"); }}
        >
          Logout
        </button>
      </div>
    </nav>
  );
}

function Home() {
  const session = getValidSession();
  if (!session.valid) {
    if (session.expired) {
      setSessionExpiredMessage(SESSION_EXPIRED_MESSAGE);
    }
    return <Navigate to="/login" state={session.expired ? { sessionExpired: true } : undefined} replace />;
  }
  const { user } = session;
  if (user.role === "PATIENT") return <Navigate to="/patient" replace />;
  if (user.role === "DOCTOR") return <Navigate to="/doctor" replace />;
  if (user.role === "ADMIN") return <Navigate to="/admin" replace />;
  return null;
}

export default function App() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    return setSessionExpiredHandler((message) => {
      setSessionExpiredMessage(message);
      if (!["/login", "/register", "/verify-email"].includes(location.pathname)) {
        navigate("/login", { replace: true, state: { sessionExpired: true, message } });
      }
    });
  }, [navigate, location.pathname]);

  return (
    <div className="min-h-screen relative bg-gradient-to-br from-sky-50/80 via-blue-50/50 to-teal-50/70 font-sans text-slate-900 selection:bg-teal-500/20 selection:text-teal-900">
      {/* Subtle Vitalis Clinical Ambient Glows */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0" aria-hidden="true">
        <div className="absolute -top-40 -left-40 w-[500px] h-[500px] rounded-full bg-gradient-to-br from-cyan-200/25 via-sky-200/20 to-blue-200/15 blur-3xl" />
        <div className="absolute top-1/3 -right-40 w-[600px] h-[600px] rounded-full bg-gradient-to-tl from-teal-200/25 via-emerald-100/20 to-sky-200/15 blur-3xl" />
        <div className="absolute -bottom-40 left-1/3 w-[550px] h-[550px] rounded-full bg-gradient-to-tr from-sky-200/20 via-teal-100/25 to-blue-100/15 blur-3xl" />
      </div>

      <div className="relative z-10 min-h-screen">
        <Nav />
        <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/" element={<Home />} />
        <Route
          path="/patient"
          element={<Protected role="PATIENT"><PatientDashboard /></Protected>}
        />
        <Route
          path="/patient/appointments"
          element={<Protected role="PATIENT"><PatientAppointments /></Protected>}
        />
        <Route
          path="/patient/medical-history"
          element={<Protected role="PATIENT"><PatientMedicalHistory /></Protected>}
        />
        <Route
          path="/patient/medications"
          element={<Protected role="PATIENT"><PatientMedications /></Protected>}
        />
        <Route
          path="/patient/profile"
          element={<Protected role="PATIENT"><PatientProfile /></Protected>}
        />
        <Route
          path="/patient/book"
          element={<Protected role="PATIENT"><BookAppointment /></Protected>}
        />
        <Route
          path="/doctor"
          element={<Protected role="DOCTOR"><DoctorDashboard /></Protected>}
        />
        <Route
          path="/doctor/appointments/:appointmentId"
          element={<Protected role="DOCTOR"><ConsultationWorkspace /></Protected>}
        />
        <Route
          path="/doctor/schedule"
          element={<Protected role="DOCTOR"><DoctorSchedule /></Protected>}
        />
        <Route
          path="/admin"
          element={<Protected role="ADMIN"><AdminDashboard /></Protected>}
        />
        <Route
          path="/admin/audit-logs"
          element={<Protected role="ADMIN"><AdminAuditCenter /></Protected>}
        />
      </Routes>
      </div>
    </div>
  );
}
