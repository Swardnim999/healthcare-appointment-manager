import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, saveSession } from "../api";
import MedicalParticleBackground from "../components/auth/MedicalParticleBackground.jsx";

export default function Register() {
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [registeredSuccess, setRegisteredSuccess] = useState(false);
  const [registeredEmail, setRegisteredEmail] = useState("");
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState("");

  const navigate = useNavigate();

  function set(field) {
    return (e) => setForm({ ...form, [field]: e.target.value });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setResendSuccess("");
    setLoading(true);

    try {
      // Public self-registration is patient-only; doctors are created by clinic admin.
      const data = await api("/auth/register", {
        method: "POST",
        body: {
          name: form.name.trim(),
          email: form.email.trim(),
          password: form.password,
          role: "PATIENT",
        },
      });

      if (data.token) {
        saveSession(data.token, data.user);
        navigate("/");
      } else {
        setRegisteredSuccess(true);
        setRegisteredEmail(form.email.trim());
      }
    } catch (err) {
      setError(err.message || "Failed to create account. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (!registeredEmail) return;
    setResending(true);
    setError("");
    setResendSuccess("");
    try {
      const data = await api("/auth/resend-verification", {
        method: "POST",
        body: { email: registeredEmail },
      });
      setResendSuccess(data.message || "A fresh verification link has been sent to your email.");
    } catch (err) {
      setError(err.message || "Failed to resend verification email.");
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 sm:p-6 overflow-hidden bg-gradient-to-br from-sky-100 via-blue-50/70 to-teal-100/80 font-sans selection:bg-teal-500/20 selection:text-teal-900">
      {/* 1. Atmospheric Healthcare Environment & Subtle Glowing Shapes */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <div className="absolute -top-40 -left-40 w-[550px] h-[550px] rounded-full bg-gradient-to-br from-cyan-300/35 via-sky-200/30 to-blue-300/20 blur-3xl" />
        <div className="absolute -bottom-40 -right-40 w-[600px] h-[600px] rounded-full bg-gradient-to-tl from-teal-300/35 via-emerald-200/30 to-sky-300/25 blur-3xl" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] h-[620px] rounded-[40px] bg-gradient-to-tr from-cyan-400/25 via-sky-300/35 to-teal-300/30 blur-3xl" />

        <svg
          className="absolute inset-0 w-full h-full opacity-45"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 1440 900"
          fill="none"
          preserveAspectRatio="none"
        >
          <path
            d="M-150 250 C 250 450, 550 80, 950 320 C 1150 440, 1380 260, 1600 360"
            stroke="url(#reg-vitalis-ambient-1)"
            strokeWidth="95"
            strokeLinecap="round"
            className="filter blur-[45px]"
          />
          <path
            d="M-100 750 C 350 520, 750 850, 1150 580 C 1300 480, 1480 620, 1650 520"
            stroke="url(#reg-vitalis-ambient-2)"
            strokeWidth="110"
            strokeLinecap="round"
            className="filter blur-[55px]"
          />
          <defs>
            <linearGradient id="reg-vitalis-ambient-1" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.45" />
              <stop offset="50%" stopColor="#2dd4bf" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#818cf8" stopOpacity="0.35" />
            </linearGradient>
            <linearGradient id="reg-vitalis-ambient-2" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#a7f3d0" stopOpacity="0.4" />
              <stop offset="50%" stopColor="#7dd3fc" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#93c5fd" stopOpacity="0.4" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      {/* 2. Interactive Medical Particle System with Cursor Repulsion */}
      <MedicalParticleBackground />

      {/* 3. Authentic Frosted Glass Registration Card */}
      <main className="relative z-10 w-full max-w-[430px] mx-auto animate-in fade-in zoom-in-95 duration-300">
        <div
          className="rounded-[28px] sm:rounded-[32px] p-6 sm:p-8 transition-all border border-white/85 shadow-[0_24px_64px_-12px_rgba(14,116,144,0.20),0_10px_24px_-8px_rgba(15,23,42,0.06),inset_0_1.5px_1.5px_0_rgba(255,255,255,0.95),inset_0_-1px_1px_0_rgba(255,255,255,0.3)] backdrop-blur-2xl"
          style={{
            background:
              "linear-gradient(135deg, rgba(255, 255, 255, 0.74) 0%, rgba(240, 249, 255, 0.48) 50%, rgba(225, 246, 255, 0.58) 100%)",
          }}
        >
          {/* Brand Header */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 via-sky-600 to-teal-500 flex items-center justify-center shadow-md shadow-blue-500/25 shrink-0 text-white border border-white/40">
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path
                  d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
                  fill="currentColor"
                  fillOpacity="0.95"
                />
                <path
                  d="M12 7.5v6M9 10.5h6"
                  stroke="#ffffff"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div>
              <span className="font-manrope font-extrabold text-lg text-slate-900 tracking-tight block leading-tight">
                Vitalis Health
              </span>
              <span className="text-[11px] font-semibold text-teal-700 tracking-wide block">
                Care that connects
              </span>
            </div>
          </div>

          {!registeredSuccess ? (
            <>
              {/* Heading */}
              <div className="mt-5 mb-5">
                <h1 className="font-manrope font-extrabold text-2xl text-slate-900 tracking-tight leading-snug">
                  Create patient account
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
                  Sign up for seamless online appointment scheduling
                </p>
              </div>

              {/* Error Banner */}
              {error && (
                <div className="mb-4 p-3 bg-red-50/90 backdrop-blur-md text-red-900 rounded-xl border border-red-200 text-xs flex items-start gap-2 animate-in fade-in">
                  <span className="material-symbols-outlined text-[17px] text-red-600 shrink-0 mt-0.5">
                    error
                  </span>
                  <div className="flex-1 font-medium">{error}</div>
                </div>
              )}

              {/* Registration Form */}
              <form onSubmit={handleSubmit} className="space-y-3.5">
                {/* Full Name */}
                <div className="space-y-1">
                  <label
                    htmlFor="reg-name"
                    className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider"
                  >
                    Full Name
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <span className="material-symbols-outlined text-[18px]">person</span>
                    </div>
                    <input
                      id="reg-name"
                      type="text"
                      value={form.name}
                      onChange={set("name")}
                      required
                      placeholder="e.g. Sarah Jenkins"
                      className="w-full pl-9 pr-3.5 py-2.5 bg-white/65 focus:bg-white/90 backdrop-blur-md border border-white/90 focus:border-teal-500 focus:ring-3 focus:ring-teal-500/20 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium shadow-[inset_0_1px_2px_rgba(0,0,0,0.02)]"
                    />
                  </div>
                </div>

                {/* Email */}
                <div className="space-y-1">
                  <label
                    htmlFor="reg-email"
                    className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider"
                  >
                    Email Address
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <span className="material-symbols-outlined text-[18px]">mail</span>
                    </div>
                    <input
                      id="reg-email"
                      type="email"
                      value={form.email}
                      onChange={set("email")}
                      required
                      placeholder="youremail@example.com"
                      className="w-full pl-9 pr-3.5 py-2.5 bg-white/65 focus:bg-white/90 backdrop-blur-md border border-white/90 focus:border-teal-500 focus:ring-3 focus:ring-teal-500/20 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium shadow-[inset_0_1px_2px_rgba(0,0,0,0.02)]"
                    />
                  </div>
                </div>

                {/* Password */}
                <div className="space-y-1">
                  <label
                    htmlFor="reg-password"
                    className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                      <span className="material-symbols-outlined text-[18px]">lock</span>
                    </div>
                    <input
                      id="reg-password"
                      type={showPassword ? "text" : "password"}
                      value={form.password}
                      onChange={set("password")}
                      required
                      placeholder="Create a strong password"
                      className="w-full pl-9 pr-10 py-2.5 bg-white/65 focus:bg-white/90 backdrop-blur-md border border-white/90 focus:border-teal-500 focus:ring-3 focus:ring-teal-500/20 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium shadow-[inset_0_1px_2px_rgba(0,0,0,0.02)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 focus:outline-none"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      <span className="material-symbols-outlined text-[18px]">
                        {showPassword ? "visibility_off" : "visibility"}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Clinic Staff Notice */}
                <div className="p-2.5 bg-white/45 backdrop-blur-md rounded-xl border border-white/80 text-[11px] text-slate-600 leading-relaxed">
                  <span className="font-bold text-slate-800">Note: </span>
                  Doctor & Clinic Administrator accounts are provisioned directly by clinic management.
                </div>

                {/* Submit Button */}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-1 inline-flex items-center justify-center gap-2 py-3 px-4 bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 hover:from-blue-700 hover:to-teal-700 text-white rounded-xl font-sans text-xs sm:text-sm font-semibold shadow-md shadow-blue-500/20 hover:shadow-lg hover:shadow-teal-500/25 transition-all focus:outline-none focus:ring-3 focus:ring-teal-500/25 active:scale-[0.99] disabled:opacity-50 border border-white/20"
                >
                  {loading ? (
                    <>
                      <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>Creating Account...</span>
                    </>
                  ) : (
                    <span>Register for free</span>
                  )}
                </button>
              </form>

              {/* Back to Sign In Link */}
              <p className="text-center text-xs text-slate-600 font-medium mt-4">
                Already have an account?{" "}
                <Link
                  to="/login"
                  className="text-teal-700 font-bold hover:text-teal-800 hover:underline ml-0.5"
                >
                  Sign in
                </Link>
              </p>
            </>
          ) : (
            /* Registration Success — Email Verification Confirmation */
            <div className="mt-5 text-center space-y-4 animate-in fade-in zoom-in-95">
              <div className="w-14 h-14 rounded-2xl bg-teal-50/90 backdrop-blur-md text-teal-700 flex items-center justify-center mx-auto border border-teal-200 shadow-sm">
                <span className="material-symbols-outlined text-[30px]">mark_email_read</span>
              </div>

              <div className="space-y-1.5">
                <h2 className="font-manrope font-extrabold text-xl text-slate-900 tracking-tight">
                  Verify your email
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed max-w-sm mx-auto">
                  We've sent an activation link to <strong className="text-slate-900">{registeredEmail}</strong>.
                  Please check your inbox to verify your account and begin booking appointments.
                </p>
              </div>

              {resendSuccess && (
                <div className="p-2.5 bg-teal-50/90 backdrop-blur-md text-teal-900 rounded-xl border border-teal-200 text-xs font-semibold">
                  {resendSuccess}
                </div>
              )}

              {error && (
                <div className="p-2.5 bg-red-50/90 backdrop-blur-md text-red-900 rounded-xl border border-red-200 text-xs font-semibold">
                  {error}
                </div>
              )}

              <div className="pt-1 space-y-2.5">
                <Link
                  to="/login"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 hover:from-blue-700 hover:to-teal-700 text-white rounded-xl font-semibold text-xs sm:text-sm shadow-md shadow-blue-500/20 transition-all border border-white/20"
                >
                  <span>Return to Sign In</span>
                </Link>

                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resending}
                  className="text-xs font-semibold text-slate-600 hover:text-teal-700 hover:underline transition-colors disabled:opacity-50"
                >
                  {resending ? "Sending..." : "Didn't receive an email? Resend link"}
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
