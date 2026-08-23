import { useEffect, useState } from "react";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import { api, saveSession } from "../api";
import MedicalParticleBackground from "../components/auth/MedicalParticleBackground.jsx";

export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const navigate = useNavigate();

  const [status, setStatus] = useState("verifying"); // verifying | success | error
  const [errorMsg, setErrorMsg] = useState("");
  const [resendEmail, setResendEmail] = useState("");
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState("");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setErrorMsg("No verification token found in URL. Please click the link sent to your email.");
      return;
    }

    let isMounted = true;

    async function verifyToken() {
      try {
        const data = await api("/auth/verify-email", {
          method: "POST",
          body: { token },
        });

        if (isMounted) {
          saveSession(data.token, data.user);
          setStatus("success");
        }
      } catch (err) {
        if (isMounted) {
          setStatus("error");
          setErrorMsg(err.message || "Invalid or expired verification link.");
        }
      }
    }

    verifyToken();

    return () => {
      isMounted = false;
    };
  }, [token]);

  async function handleResend(e) {
    e.preventDefault();
    if (!resendEmail) return;
    setResending(true);
    setResendSuccess("");
    try {
      const data = await api("/auth/resend-verification", {
        method: "POST",
        body: { email: resendEmail.trim() },
      });
      setResendSuccess(data.message || "A fresh verification link has been sent to your email.");
    } catch (err) {
      setErrorMsg(err.message || "Failed to resend verification email.");
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 sm:p-6 overflow-hidden bg-gradient-to-br from-sky-100 via-blue-50/70 to-teal-100/80 font-sans selection:bg-teal-500/20 selection:text-teal-900">
      {/* 1. Atmospheric Healthcare Atmosphere */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <div className="absolute -top-40 -left-40 w-[550px] h-[550px] rounded-full bg-gradient-to-br from-cyan-300/35 via-sky-200/30 to-blue-300/20 blur-3xl" />
        <div className="absolute -bottom-40 -right-40 w-[600px] h-[600px] rounded-full bg-gradient-to-tl from-teal-300/35 via-emerald-200/30 to-sky-300/25 blur-3xl" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] h-[620px] rounded-[40px] bg-gradient-to-tr from-cyan-400/25 via-sky-300/35 to-teal-300/30 blur-3xl" />
      </div>

      {/* 2. Interactive Medical Particle System */}
      <MedicalParticleBackground />

      {/* 3. Authentic Frosted Glass Card */}
      <main className="relative z-10 w-full max-w-[420px] mx-auto animate-in fade-in zoom-in-95 duration-300">
        <div
          className="rounded-[28px] sm:rounded-[32px] p-6 sm:p-8 transition-all border border-white/85 shadow-[0_24px_64px_-12px_rgba(14,116,144,0.20),0_10px_24px_-8px_rgba(15,23,42,0.06),inset_0_1.5px_1.5px_0_rgba(255,255,255,0.95),inset_0_-1px_1px_0_rgba(255,255,255,0.3)] backdrop-blur-2xl text-center"
          style={{
            background:
              "linear-gradient(135deg, rgba(255, 255, 255, 0.74) 0%, rgba(240, 249, 255, 0.48) 50%, rgba(225, 246, 255, 0.58) 100%)",
          }}
        >
          {/* Brand Header */}
          <div className="flex items-center justify-center gap-2.5 mb-5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 via-sky-600 to-teal-500 flex items-center justify-center shadow-md shadow-blue-500/25 text-white border border-white/40">
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path
                  d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
                  fill="currentColor"
                  fillOpacity="0.95"
                />
                <path d="M12 7.5v6M9 10.5h6" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            </div>
            <span className="font-manrope font-extrabold text-lg text-slate-900 tracking-tight">
              Vitalis Health
            </span>
          </div>

          {/* State 1: Verifying in progress */}
          {status === "verifying" && (
            <div className="space-y-3 py-3 animate-in fade-in">
              <div className="w-12 h-12 rounded-full bg-teal-50/90 backdrop-blur-md text-teal-600 flex items-center justify-center mx-auto border border-teal-200">
                <span className="material-symbols-outlined text-2xl animate-spin">progress_activity</span>
              </div>
              <h1 className="font-manrope font-extrabold text-xl text-slate-900">
                Verifying your account...
              </h1>
              <p className="text-xs text-slate-600">
                Please wait while we confirm your email verification link.
              </p>
            </div>
          )}

          {/* State 2: Verification Success */}
          {status === "success" && (
            <div className="space-y-4 py-2 animate-in fade-in zoom-in-95">
              <div className="w-14 h-14 rounded-2xl bg-teal-50/90 backdrop-blur-md text-teal-600 flex items-center justify-center mx-auto border border-teal-200 shadow-sm">
                <span className="material-symbols-outlined text-[32px]">verified</span>
              </div>
              <div className="space-y-1">
                <h1 className="font-manrope font-extrabold text-xl text-slate-900">
                  Email Verified!
                </h1>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Your Vitalis Health account is now active. You have been securely signed in.
                </p>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => navigate("/")}
                  className="w-full py-2.5 px-4 bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 hover:from-blue-700 hover:to-teal-700 text-white rounded-xl font-semibold text-xs sm:text-sm shadow-md shadow-blue-500/20 transition-all border border-white/20"
                >
                  Continue to Dashboard
                </button>
              </div>
            </div>
          )}

          {/* State 3: Error / Expired Token */}
          {status === "error" && (
            <div className="space-y-4 py-2 animate-in fade-in">
              <div className="w-14 h-14 rounded-2xl bg-red-50/90 backdrop-blur-md text-red-600 flex items-center justify-center mx-auto border border-red-200 shadow-sm">
                <span className="material-symbols-outlined text-[32px]">error</span>
              </div>
              <div className="space-y-1">
                <h1 className="font-manrope font-extrabold text-xl text-slate-900">
                  Verification Failed
                </h1>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {errorMsg}
                </p>
              </div>

              {resendSuccess && (
                <div className="p-2.5 bg-teal-50/90 backdrop-blur-md text-teal-900 rounded-xl border border-teal-200 text-xs font-semibold">
                  {resendSuccess}
                </div>
              )}

              {/* Resend Form */}
              <form onSubmit={handleResend} className="space-y-2.5 pt-1">
                <input
                  type="email"
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="Enter your email to resend link"
                  required
                  className="w-full px-3.5 py-2.5 bg-white/65 focus:bg-white/90 backdrop-blur-md border border-white/90 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/15 rounded-xl text-xs sm:text-sm text-slate-900 outline-none transition-all shadow-[inset_0_1px_2px_rgba(0,0,0,0.02)]"
                />
                <button
                  type="submit"
                  disabled={resending}
                  className="w-full py-2.5 px-4 bg-gradient-to-r from-blue-600 via-sky-600 to-teal-600 hover:from-blue-700 hover:to-teal-700 text-white rounded-xl font-semibold text-xs transition-all disabled:opacity-50 border border-white/20 shadow-xs"
                >
                  {resending ? "Sending link..." : "Request New Verification Link"}
                </button>
              </form>

              <div className="pt-2 border-t border-slate-300/40">
                <Link
                  to="/login"
                  className="text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline"
                >
                  Back to Sign In
                </Link>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
