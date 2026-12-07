import { useState, useEffect } from "react";
import { Link, useNavigate, useSearchParams, useLocation } from "react-router-dom";
import {
  api,
  saveSession,
  consumeSessionExpiredMessage,
  clearSessionExpiredMessage,
  SESSION_EXPIRED_MESSAGE,
} from "../api";
import MedicalParticleBackground from "../components/auth/MedicalParticleBackground.jsx";

export default function Login() {
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [requiresVerification, setRequiresVerification] = useState(false);
  const [unverifiedEmail, setUnverifiedEmail] = useState("");
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState("");
  const [forgotModalOpen, setForgotModalOpen] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showDeveloperDemo, setShowDeveloperDemo] = useState(false);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState("");

  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const exchangeCode = searchParams.get("exchangeCode");
    const errorParam = searchParams.get("error");
    const notice = consumeSessionExpiredMessage();

    if (exchangeCode) {
      setSessionExpiredNotice("");
      setGoogleLoading(true);
      setError("");
      api("/auth/exchange", {
        method: "POST",
        body: { exchangeCode },
      })
        .then((data) => {
          saveSession(data.token, data.user);
          navigate("/", { replace: true });
        })
        .catch((err) => {
          setError(err.message || "Failed to complete Google authentication.");
        })
        .finally(() => {
          setGoogleLoading(false);
        });
    } else if (errorParam) {
      setError(decodeURIComponent(errorParam));
    } else if (notice || location.state?.sessionExpired) {
      setSessionExpiredNotice(notice || location.state?.message || SESSION_EXPIRED_MESSAGE);
    }
  }, [searchParams, navigate, location.state]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setResendSuccess("");
    setSessionExpiredNotice("");
    clearSessionExpiredMessage();
    setLoading(true);
    setRequiresVerification(false);

    try {
      const data = await api("/auth/login", {
        method: "POST",
        body: { email: email.trim(), password },
      });
      saveSession(data.token, data.user);
      navigate("/");
    } catch (err) {
      if (err.message?.includes("verify your email") || err.requiresVerification) {
        setRequiresVerification(true);
        setUnverifiedEmail(email.trim());
      }
      setError(err.message || "Invalid credentials. Please check your email and password.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResendVerification() {
    if (!unverifiedEmail && !email) return;
    setResending(true);
    setError("");
    setResendSuccess("");

    try {
      const data = await api("/auth/resend-verification", {
        method: "POST",
        body: { email: (unverifiedEmail || email).trim() },
      });
      setResendSuccess(data.message || "A fresh verification link has been sent to your email.");
    } catch (err) {
      setError(err.message || "Failed to resend verification email.");
    } finally {
      setResending(false);
    }
  }

  async function handleGoogleLogin() {
    setGoogleLoading(true);
    setError("");
    try {
      const data = await api("/auth/google/url");
      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err) {
      setError(err.message || "Google sign-in is not configured in this environment.");
    } finally {
      setGoogleLoading(false);
    }
  }

  function autofillDemo(userEmail, userPass) {
    setEmail(userEmail);
    setPassword(userPass);
    setError("");
    setRequiresVerification(false);
  }

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 sm:p-6 overflow-hidden bg-gradient-to-br from-sky-100 via-blue-50/70 to-teal-100/80 font-sans selection:bg-teal-500/20 selection:text-teal-900">
      {/* 1. Atmospheric Healthcare Environment & Subtle Glowing Shapes */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        {/* Soft Ambient Corner Glows */}
        <div className="absolute -top-40 -left-40 w-[550px] h-[550px] rounded-full bg-gradient-to-br from-cyan-300/35 via-sky-200/30 to-blue-300/20 blur-3xl" />
        <div className="absolute -bottom-40 -right-40 w-[600px] h-[600px] rounded-full bg-gradient-to-tl from-teal-300/35 via-emerald-200/30 to-sky-300/25 blur-3xl" />

        {/* Luminous Halo Bloom directly behind the Glass Card */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] h-[620px] rounded-[40px] bg-gradient-to-tr from-cyan-400/25 via-sky-300/35 to-teal-300/30 blur-3xl" />

        {/* Abstract Healthcare Flowing Ribbons */}
        <svg
          className="absolute inset-0 w-full h-full opacity-45"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 1440 900"
          fill="none"
          preserveAspectRatio="none"
        >
          <path
            d="M-150 250 C 250 450, 550 80, 950 320 C 1150 440, 1380 260, 1600 360"
            stroke="url(#vitalis-ambient-1)"
            strokeWidth="95"
            strokeLinecap="round"
            className="filter blur-[45px]"
          />
          <path
            d="M-100 750 C 350 520, 750 850, 1150 580 C 1300 480, 1480 620, 1650 520"
            stroke="url(#vitalis-ambient-2)"
            strokeWidth="110"
            strokeLinecap="round"
            className="filter blur-[55px]"
          />
          <defs>
            <linearGradient id="vitalis-ambient-1" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.45" />
              <stop offset="50%" stopColor="#2dd4bf" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#818cf8" stopOpacity="0.35" />
            </linearGradient>
            <linearGradient id="vitalis-ambient-2" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#a7f3d0" stopOpacity="0.4" />
              <stop offset="50%" stopColor="#7dd3fc" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#93c5fd" stopOpacity="0.4" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      {/* 2. Interactive Medical Particle System with Cursor Repulsion */}
      <MedicalParticleBackground />

      {/* 3. Authentic Frosted Glass Login Card */}
      <main className="relative z-10 w-full max-w-[430px] mx-auto animate-in fade-in zoom-in-95 duration-300">
        <div
          className="rounded-[28px] sm:rounded-[32px] p-6 sm:p-8 transition-all border border-white/85 shadow-[0_24px_64px_-12px_rgba(14,116,144,0.20),0_10px_24px_-8px_rgba(15,23,42,0.06),inset_0_1.5px_1.5px_0_rgba(255,255,255,0.95),inset_0_-1px_1px_0_rgba(255,255,255,0.3)] backdrop-blur-2xl"
          style={{
            background:
              "linear-gradient(135deg, rgba(255, 255, 255, 0.74) 0%, rgba(240, 249, 255, 0.48) 50%, rgba(225, 246, 255, 0.58) 100%)",
          }}
        >
          {/* Brand Emblem & Logo */}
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

          {/* Heading & Subtitle */}
          <div className="mt-5 mb-5">
            <h1 className="font-manrope font-extrabold text-2xl text-slate-900 tracking-tight leading-snug">
              Welcome back
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
              Sign in to continue to your account
            </p>
          </div>

          {/* Email Verification Alert Banner */}
          {requiresVerification && (
            <div className="mb-4 p-3 bg-amber-50/90 backdrop-blur-md rounded-xl border border-amber-200/90 text-xs text-amber-950 space-y-2 animate-in fade-in">
              <div className="flex items-start gap-2">
                <span className="material-symbols-outlined text-[17px] text-amber-700 shrink-0 mt-0.5">
                  mark_email_unread
                </span>
                <div>
                  <span className="font-bold block text-amber-950">Email Verification Required</span>
                  <span className="text-[11px] leading-relaxed text-amber-900/90">
                    A verification link was sent to <strong>{unverifiedEmail || email}</strong>. Please check your inbox.
                  </span>
                </div>
              </div>
              <div className="flex items-center justify-end pt-1">
                <button
                  type="button"
                  onClick={handleResendVerification}
                  disabled={resending}
                  className="px-2.5 py-1 bg-amber-200/80 hover:bg-amber-200 text-amber-950 font-bold rounded-lg text-[11px] transition-colors inline-flex items-center gap-1 disabled:opacity-50"
                >
                  {resending ? "Sending..." : "Resend Verification Email"}
                </button>
              </div>
            </div>
          )}

          {/* Resend Success Toast */}
          {resendSuccess && (
            <div className="mb-4 p-3 bg-teal-50/90 backdrop-blur-md text-teal-950 rounded-xl border border-teal-200 text-xs flex items-center justify-between animate-in fade-in">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[17px] text-teal-700">check_circle</span>
                <span className="font-semibold text-[11px]">{resendSuccess}</span>
              </div>
              <button
                onClick={() => setResendSuccess("")}
                className="text-[10px] uppercase font-bold text-teal-700 hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Session Expired Banner */}
          {sessionExpiredNotice && !error && !requiresVerification && (
            <div
              role="alert"
              className="mb-4 p-3 bg-amber-50/95 backdrop-blur-md text-amber-950 rounded-xl border border-amber-300/80 text-xs flex items-start gap-2 animate-in fade-in"
            >
              <span className="material-symbols-outlined text-[17px] text-amber-700 shrink-0 mt-0.5">
                schedule
              </span>
              <div className="flex-1 font-semibold">{sessionExpiredNotice}</div>
              <button
                type="button"
                onClick={() => setSessionExpiredNotice("")}
                className="text-[10px] uppercase font-bold text-amber-800 hover:underline ml-1"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Error Message */}
          {error && !requiresVerification && (
            <div className="mb-4 p-3 bg-red-50/90 backdrop-blur-md text-red-900 rounded-xl border border-red-200 text-xs flex items-start gap-2 animate-in fade-in">
              <span className="material-symbols-outlined text-[17px] text-red-600 shrink-0 mt-0.5">
                error
              </span>
              <div className="flex-1 font-medium">{error}</div>
              <button
                onClick={() => setError("")}
                className="text-[10px] uppercase font-bold text-red-700 hover:underline ml-1"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Login Form */}
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {/* Email Field */}
            <div className="space-y-1">
              <label
                htmlFor="login-email"
                className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider"
              >
                Email
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <span className="material-symbols-outlined text-[18px]">mail</span>
                </div>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError("");
                    setRequiresVerification(false);
                  }}
                  required
                  placeholder="youremail@example.com"
                  className="w-full pl-9 pr-3.5 py-2.5 bg-white/65 focus:bg-white/90 backdrop-blur-md border border-white/90 focus:border-teal-500 focus:ring-3 focus:ring-teal-500/20 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-all font-medium shadow-[inset_0_1px_2px_rgba(0,0,0,0.02)]"
                />
              </div>
            </div>

            {/* Password Field */}
            <div className="space-y-1">
              <label
                htmlFor="login-password"
                className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider"
              >
                Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <span className="material-symbols-outlined text-[18px]">lock</span>
                </div>
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setError("");
                  }}
                  required
                  placeholder="Enter your password"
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

              {/* Forgot Password Link */}
              <div className="flex justify-end pt-0.5">
                <button
                  type="button"
                  onClick={() => setForgotModalOpen(true)}
                  className="text-[11px] font-semibold text-teal-700 hover:text-teal-800 hover:underline"
                >
                  Forgot Password?
                </button>
              </div>
            </div>

            {/* Primary Sign In Button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full mt-1 inline-flex items-center justify-center gap-2 py-3 px-4 bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 hover:from-blue-700 hover:to-teal-700 text-white rounded-xl font-sans text-xs sm:text-sm font-semibold shadow-md shadow-blue-500/20 hover:shadow-lg hover:shadow-teal-500/25 transition-all focus:outline-none focus:ring-3 focus:ring-teal-500/25 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed border border-white/20"
            >
              {loading ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Signing in...</span>
                </>
              ) : (
                <span>Sign in</span>
              )}
            </button>
          </form>

          {/* Clean Divider */}
          <div className="relative my-4">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-slate-300/50" />
            </div>
            <div className="relative flex justify-center text-[10px] uppercase tracking-wider">
              <span className="bg-white/75 backdrop-blur-md px-3 text-slate-500 font-semibold rounded-full border border-white/60">
                or continue with
              </span>
            </div>
          </div>

          {/* Single Social Login: Continue with Google */}
          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={googleLoading}
            className="w-full inline-flex items-center justify-center gap-2.5 py-2.5 px-4 bg-white/65 hover:bg-white/95 backdrop-blur-md border border-white/90 text-slate-700 hover:text-slate-900 rounded-xl text-xs sm:text-sm font-semibold shadow-xs transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/20 active:scale-[0.99] disabled:opacity-50"
          >
            {googleLoading ? (
              <span className="w-3.5 h-3.5 border-2 border-slate-400/30 border-t-slate-600 rounded-full animate-spin" />
            ) : (
              <svg className="w-4 h-4" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                />
              </svg>
            )}
            <span>Continue with Google</span>
          </button>

          {/* Registration Redirect Link */}
          <p className="text-center text-xs text-slate-600 font-medium mt-4">
            Don't have an account?{" "}
            <Link
              to="/register"
              className="text-teal-700 font-bold hover:text-teal-800 hover:underline ml-0.5"
            >
              Register for free
            </Link>
          </p>

          {/* Developer Demo Access (Secondary / Unobtrusive) */}
          <div className="mt-4 pt-3 border-t border-slate-300/40">
            <button
              type="button"
              onClick={() => setShowDeveloperDemo(!showDeveloperDemo)}
              className="w-full text-center text-[11px] font-semibold text-slate-500 hover:text-slate-800 transition-colors flex items-center justify-center gap-1.5 group"
            >
              <span className="material-symbols-outlined text-[14px] text-slate-400 group-hover:text-teal-600">
                terminal
              </span>
              <span>Developer Demo Access</span>
              <span className="material-symbols-outlined text-[14px] text-slate-400">
                {showDeveloperDemo ? "expand_less" : "expand_more"}
              </span>
            </button>

            {showDeveloperDemo && (
              <div className="mt-2.5 p-2.5 rounded-xl bg-white/45 backdrop-blur-md border border-white/80 space-y-2 animate-in fade-in duration-200">
                <div className="text-[9px] font-bold text-slate-500 uppercase tracking-wider text-center">
                  1-Click Evaluator Credentials
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => autofillDemo("patient@clinic.test", "Patient@123")}
                    className="p-2 rounded-lg bg-white/70 hover:bg-teal-50 border border-white/80 hover:border-teal-300 text-center transition-all shadow-xs group"
                  >
                    <span className="text-[11px] font-bold text-slate-800 group-hover:text-teal-700 block">
                      Patient
                    </span>
                    <span className="text-[9px] text-slate-500 block truncate font-mono">patient@...</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => autofillDemo("dr.rao@clinic.test", "Doctor@123")}
                    className="p-2 rounded-lg bg-white/70 hover:bg-emerald-50 border border-white/80 hover:border-emerald-300 text-center transition-all shadow-xs group"
                  >
                    <span className="text-[11px] font-bold text-slate-800 group-hover:text-emerald-700 block">
                      Doctor
                    </span>
                    <span className="text-[9px] text-slate-500 block truncate font-mono">dr.rao@...</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => autofillDemo("admin@clinic.test", "Admin@123")}
                    className="p-2 rounded-lg bg-white/70 hover:bg-blue-50 border border-white/80 hover:border-blue-300 text-center transition-all shadow-xs group"
                  >
                    <span className="text-[11px] font-bold text-slate-800 group-hover:text-blue-700 block">
                      Admin
                    </span>
                    <span className="text-[9px] text-slate-500 block truncate font-mono">admin@...</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Forgot Password Information Modal */}
      {forgotModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in"
          onClick={() => setForgotModalOpen(false)}
        >
          <div
            className="bg-white/90 backdrop-blur-2xl rounded-2xl border border-white/80 shadow-2xl max-w-sm w-full p-6 space-y-3.5 animate-in zoom-in-95"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center border border-teal-200 shrink-0">
                <span className="material-symbols-outlined text-[20px]">lock_reset</span>
              </div>
              <div>
                <h3 className="font-manrope font-bold text-base text-slate-900">
                  Password Recovery
                </h3>
                <p className="text-xs text-slate-500">Vitalis Health Account Security</p>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              To reset your password, please contact clinic administration at{" "}
              <strong className="text-slate-900">support@vitalishealth.com</strong> or use the Developer Demo Access credentials below for evaluation.
            </p>

            <div className="p-2.5 bg-slate-50/80 rounded-xl text-[11px] text-slate-600 space-y-1 font-mono border border-slate-200/60">
              <div><strong>Patient:</strong> patient@clinic.test / Patient@123</div>
              <div><strong>Doctor:</strong> dr.rao@clinic.test / Doctor@123</div>
              <div><strong>Admin:</strong> admin@clinic.test / Admin@123</div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setForgotModalOpen(false)}
                className="px-3.5 py-1.5 bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 hover:from-blue-700 hover:to-teal-700 text-white rounded-xl text-xs font-semibold shadow-xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
