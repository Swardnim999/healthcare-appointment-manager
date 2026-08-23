import { GoogleGenAI } from "@google/genai";

let cachedClient = null;
let lastApiKey = null;

function getClient() {
  if (mockGeminiClient) return mockGeminiClient;
  if (!process.env.GEMINI_API_KEY) return null;
  if (cachedClient && lastApiKey === process.env.GEMINI_API_KEY) {
    return cachedClient;
  }
  lastApiKey = process.env.GEMINI_API_KEY;
  cachedClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return cachedClient;
}

let mockGeminiClient = null;

export function setGeminiClientMock(mock) {
  mockGeminiClient = mock;
}

export function getGeminiClientMock() {
  return mockGeminiClient;
}

const getModel = () => process.env.GEMINI_MODEL || "gemini-3.6-flash";

export function normalizeUrgency(urgency) {
  if (typeof urgency !== "string") return "MEDIUM";
  const normalized = urgency.trim().toUpperCase();
  if (["LOW", "MEDIUM", "HIGH"].includes(normalized)) {
    return normalized;
  }
  return "MEDIUM";
}

/**
 * Calls Gemini and requires strict structured JSON back. If the model, network,
 * or key fails for any reason, we NEVER throw up to the route handler — booking
 * flows must not break because the LLM is down. Instead we return a safe
 * deterministic fallback object and mark it with _aiFailed so the UI/DB can
 * flag "AI summary unavailable".
 */
export async function callGeminiJSON(systemPrompt, userPrompt, fallback, schema) {
  const activeClient = getClient();
  if (!activeClient) {
    console.warn("[llm] GEMINI_API_KEY not set — returning fallback summary");
    return { ...fallback, _aiFailed: true };
  }
  try {
    let text = "";

    if (typeof activeClient.models?.generateContent === "function") {
      const config = {
        systemInstruction: systemPrompt,
        responseMimeType: "application/json",
        maxOutputTokens: 2048,
      };
      if (schema) {
        config.responseSchema = schema;
      }
      const response = await activeClient.models.generateContent({
        model: getModel(),
        contents: userPrompt,
        config,
      });
      text = typeof response.text === "function" ? response.text() : (response.text || "");
    } else if (typeof activeClient.generateContent === "function") {
      const response = await activeClient.generateContent({
        model: MODEL,
        contents: userPrompt,
        systemInstruction: systemPrompt,
      });
      text = typeof response.text === "function" ? response.text() : (response.text || "");
    } else {
      throw new Error("Invalid Gemini client or mock interface");
    }

    // Strip markdown code fences if present
    const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...fallback, _aiFailed: true };
    }
    return { ...parsed, _aiFailed: false };
  } catch (err) {
    console.error("[llm] Gemini call failed:", err.message);
    return { ...fallback, _aiFailed: true };
  }
}

/**
 * Pre-visit summary: analyses patient-submitted symptoms and returns
 * urgency + chief complaint + suggested questions for the doctor.
 *
 * Clinical Intake Boundaries:
 * - AI is a clinical intake assistant.
 * - It must NEVER diagnose.
 * - It only analyzes patient-submitted symptoms for intake prioritization.
 * - It must return LOW/MEDIUM/HIGH urgency, chief complaint, and suggested questions.
 * - It must not recommend treatment or medication.
 */
export async function generatePreVisitSummary(symptomText) {
  const systemPrompt = `You are a clinical intake assistant. You must NEVER diagnose.
Analyze patient-submitted symptoms for clinical intake prioritization only.
Respond with JSON matching this exact structure:
{"urgency": "LOW" | "MEDIUM" | "HIGH", "chiefComplaint": string, "suggestedQuestions": [string, string, string]}
Do not recommend treatment, medication, or provide clinical diagnoses.`;

  const userPrompt = `Analyze these symptoms for intake prioritization:
Urgency level (LOW / MEDIUM / HIGH), chief complaint, and three suggested questions for the doctor.
Patient Symptoms: ${symptomText}`;

  const preVisitSchema = {
    type: "OBJECT",
    properties: {
      urgency: { type: "STRING", enum: ["LOW", "MEDIUM", "HIGH"] },
      chiefComplaint: { type: "STRING" },
      suggestedQuestions: {
        type: "ARRAY",
        items: { type: "STRING" },
      },
    },
    required: ["urgency", "chiefComplaint", "suggestedQuestions"],
  };

  const fallback = {
    urgency: "MEDIUM",
    chiefComplaint: typeof symptomText === "string" ? symptomText.slice(0, 140) : "Symptoms provided",
    suggestedQuestions: [
      "Could you describe when the symptoms started?",
      "Have you noticed anything that makes it better or worse?",
      "Are you currently taking any medication?",
    ],
  };

  const result = await callGeminiJSON(systemPrompt, userPrompt, fallback, preVisitSchema);

  // Validate and normalize urgency
  result.urgency = normalizeUrgency(result.urgency);
  if (!result.chiefComplaint || typeof result.chiefComplaint !== "string") {
    result.chiefComplaint = fallback.chiefComplaint;
  }
  if (!Array.isArray(result.suggestedQuestions) || result.suggestedQuestions.length === 0) {
    result.suggestedQuestions = fallback.suggestedQuestions;
  }

  return result;
}

/**
 * Post-visit summary: turns the doctor's clinical notes + prescription into
 * a patient-friendly explanation with a medication schedule and next steps.
 *
 * Medical Communication Boundaries:
 * - AI is a medical communication assistant.
 * - It summarizes doctor-provided clinical notes in plain, warm, patient-friendly language.
 * - It must not invent diagnoses, medications, doses, or clinical facts.
 * - The doctor remains the clinical decision-maker.
 * - It should explain the doctor's existing information in patient-friendly language.
 */
export async function generatePostVisitSummary(clinicalNotes, prescription) {
  const systemPrompt = `You are a medical communication assistant that explains doctor-provided clinical notes in plain, warm, patient-friendly language (avoid medical jargon).
Do not invent diagnoses, medications, doses, or clinical facts. The doctor remains the clinical decision-maker. Explain the doctor's existing information clearly.
Respond with JSON matching this exact structure:
{"summary": string, "medicationSchedule": [{"drug": string, "instructions": string}], "followUpSteps": [string]}`;

  const userPrompt = `Convert these doctor-recorded clinical notes and prescriptions into a patient-friendly summary with medication schedule and follow-up steps.
Clinical notes: ${clinicalNotes}
Prescription: ${JSON.stringify(prescription || [])}`;

  const postVisitSchema = {
    type: "OBJECT",
    properties: {
      summary: { type: "STRING" },
      medicationSchedule: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            drug: { type: "STRING" },
            instructions: { type: "STRING" },
          },
          required: ["drug", "instructions"],
        },
      },
      followUpSteps: {
        type: "ARRAY",
        items: { type: "STRING" },
      },
    },
    required: ["summary", "medicationSchedule", "followUpSteps"],
  };

  const fallback = {
    summary:
      "Your doctor has recorded notes from your visit. Please refer to your prescription for medication details, and contact the clinic if you have questions.",
    medicationSchedule: (prescription || []).map((p) => ({
      drug: p.drug,
      instructions: `${p.dose}, ${p.frequency}, for ${p.days} day(s)`,
    })),
    followUpSteps: ["Contact the clinic if symptoms persist or worsen."],
  };

  const result = await callGeminiJSON(systemPrompt, userPrompt, fallback, postVisitSchema);

  if (!result.summary || typeof result.summary !== "string") {
    result.summary = fallback.summary;
  }
  if (!Array.isArray(result.medicationSchedule)) {
    result.medicationSchedule = fallback.medicationSchedule;
  }
  if (!Array.isArray(result.followUpSteps)) {
    result.followUpSteps = fallback.followUpSteps;
  }

  return result;
}
