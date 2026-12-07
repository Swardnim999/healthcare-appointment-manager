import { getAiUrgencyInfo, parseJsonSafe } from "../utils/clinicalHelpers";

export default function AiPreVisitSummaryCard({ appointment, loading }) {
  if (loading) {
    return (
      <section className="vitalis-glass-card rounded-2xl p-6 animate-pulse">
        <div className="flex justify-between items-center mb-4">
          <div className="h-5 w-40 bg-white/60 rounded"></div>
          <div className="h-5 w-24 bg-white/60 rounded-full"></div>
        </div>
        <div className="h-24 bg-white/60 rounded-xl"></div>
      </section>
    );
  }

  const aiData = parseJsonSafe(appointment?.preVisitSummary);
  const urgencyInfo = getAiUrgencyInfo(appointment);
  const chiefComplaint = aiData?.chiefComplaint || appointment?.symptomText || "";
  const suggestedQuestions = Array.isArray(aiData?.suggestedQuestions) ? aiData.suggestedQuestions : [];
  const isFallback = urgencyInfo.isFallback || !urgencyInfo.isAssessed;

  return (
    <section className="vitalis-glass-card vitalis-glass-card-hover rounded-2xl p-6 relative overflow-hidden transition-all">
      <div className="relative z-10">
        {/* Header with Title and Badges */}
        <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-sky-500/15 text-sky-800 border border-sky-500/20 flex items-center justify-center shadow-xs">
              <span className="material-symbols-outlined text-[18px]">
                {urgencyInfo.isAssessed ? "smart_toy" : "assignment"}
              </span>
            </div>
            <h3 className="font-manrope font-bold text-base sm:text-lg text-slate-900">
              {urgencyInfo.isAssessed ? "AI Pre-Visit Summary" : "Pre-Visit Intake Summary"}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {appointment && (
              <span className={`font-sans text-[11px] px-2.5 py-0.5 rounded-full border font-semibold shadow-xs ${urgencyInfo.badgeClass}`}>
                {urgencyInfo.fullLabel}
              </span>
            )}
          </div>
        </div>

        {/* Content Box */}
        {appointment && (chiefComplaint || suggestedQuestions.length > 0) ? (
          <div className="space-y-4">
            <div className="bg-white/50 backdrop-blur-md rounded-xl p-4 border border-white/80 text-slate-700 font-sans text-sm leading-relaxed shadow-xs">
              <p className="text-slate-900 font-bold mb-1">Chief Complaint & Reported Symptoms:</p>
              <p className="italic text-slate-700 font-medium">"{chiefComplaint}"</p>
              {isFallback && (
                <p className="text-xs text-amber-900 mt-2 bg-amber-50/90 p-2.5 rounded-lg border border-amber-200">
                  AI assessment unavailable — clinician review required. Standard intake details are shown for your doctor.
                </p>
              )}
            </div>

            {/* Suggested / Standard Screening Questions */}
            {suggestedQuestions.length > 0 && (
              <div className="bg-white/50 backdrop-blur-md rounded-xl p-4 border border-white/80 shadow-xs">
                <p className="font-manrope font-bold text-xs text-slate-800 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-teal-600 text-[16px]">help_outline</span>
                  {urgencyInfo.isFallback
                    ? "Standard Intake Questions for Your Visit"
                    : "Suggested Discussion Questions for Your Visit"}
                </p>
                <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700">
                  {suggestedQuestions.map((q, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="text-teal-600 font-bold">•</span>
                      <span>{q}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Explanatory Disclaimer */}
            <p className="text-[11px] text-slate-500 font-medium flex items-center gap-1.5 pt-1">
              <span className="material-symbols-outlined text-[15px] text-sky-600 shrink-0">info</span>
              <span>
                {urgencyInfo.isAssessed
                  ? "Based on the symptoms you provided. This is an AI-assisted assessment, not a diagnosis."
                  : "Standard intake details based on submitted symptoms. Your clinician will review and assess priority during your visit."}
              </span>
            </p>
          </div>
        ) : (
          <div className="bg-white/50 backdrop-blur-md rounded-xl p-4 border border-white/80 text-slate-600 font-sans text-xs sm:text-sm leading-relaxed shadow-xs">
            <p className="text-slate-900 font-bold mb-1">No symptom summary on file</p>
            <p className="text-slate-600 font-medium">
              When booking an appointment, you can enter your symptoms to automatically generate a pre-visit clinical summary for your doctor.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
