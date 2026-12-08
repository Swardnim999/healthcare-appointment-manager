import { GoogleGenAI } from "@google/genai";

let cachedClient = null;
let lastApiKey = null;

const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
const DEFAULT_GEMINI_TIMEOUT_MS = 20000;
const DEFAULT_GEMINI_TOTAL_TIMEOUT_MS = 45000;
const MIN_GOOGLE_SERVER_TIMEOUT_MS = 10000;
const DEFAULT_GEMINI_MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 2000;
const VALID_THINKING_LEVELS = new Set(["MINIMAL", "LOW", "MEDIUM", "HIGH"]);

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

export function getGeminiModel() {
  const configured = process.env.GEMINI_MODEL?.trim();
  return configured || DEFAULT_GEMINI_MODEL;
}

function getTimeoutMs() {
  const parsed = Number(process.env.GEMINI_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed >= 500 ? parsed : DEFAULT_GEMINI_TIMEOUT_MS;
}

function getTotalTimeoutMs() {
  const parsed = Number(process.env.GEMINI_TOTAL_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed >= 500 ? parsed : DEFAULT_GEMINI_TOTAL_TIMEOUT_MS;
}

function getMaxRetries() {
  const parsed = Number(process.env.GEMINI_MAX_RETRIES);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 3 ? parsed : DEFAULT_GEMINI_MAX_RETRIES;
}

/**
 * Resolves the thinking level for the configured model without assuming every
 * Gemini 3 model supports identical thinking parameters.
 */
export function getGeminiThinkingLevel(model = getGeminiModel()) {
  const configured = process.env.GEMINI_THINKING_LEVEL?.trim().toUpperCase();
  if (configured) {
    if (configured === "NONE" || configured === "OFF" || configured === "DEFAULT") {
      return null;
    }
    if (VALID_THINKING_LEVELS.has(configured)) {
      return configured;
    }
    return null;
  }

  const normalizedModel = String(model || "").trim().toLowerCase();
  if (normalizedModel === "gemini-3.8-flash" || normalizedModel.startsWith("gemini-3.8-flash-")) {
    return "LOW";
  }

  return null;
}

/**
 * Strictly validates an AI-assessed urgency string.
 * Returns "LOW" | "MEDIUM" | "HIGH", or null if missing/unrecognized.
 * Never invents or defaults unassessed/invalid urgency to MEDIUM or LOW.
 */
export function normalizeUrgency(urgency) {
  if (typeof urgency !== "string") return null;
  const normalized = urgency.trim().toUpperCase();
  if (["LOW", "MEDIUM", "HIGH"].includes(normalized)) {
    return normalized;
  }
  return null;
}

/**
 * Resolves the authoritative AI-assessed urgency for an appointment DTO.
 * Guarantees historical fallback records containing _aiFailed: true return null
 * even if an older DB column persisted "MEDIUM".
 */
export function resolveEffectiveAiUrgency(preVisitSummary, storedUrgency = null) {
  let parsedSummary = preVisitSummary;
  if (typeof preVisitSummary === "string") {
    try {
      parsedSummary = JSON.parse(preVisitSummary);
    } catch {
      parsedSummary = null;
    }
  }
  if (parsedSummary && parsedSummary._aiFailed === true) {
    return null;
  }
  const candidate = parsedSummary?.urgency !== undefined ? parsedSummary.urgency : storedUrgency;
  return normalizeUrgency(candidate);
}

function extractHttpStatus(err) {
  const raw = err?.status ?? err?.statusCode ?? err?.response?.status ?? err?.cause?.status;
  const num = Number(raw);
  if (Number.isInteger(num) && num >= 100 && num < 600) return num;
  const msgMatch = String(err?.message || "").match(/\b(400|401|403|404|408|429|500|502|503|504)\b/);
  return msgMatch ? Number(msgMatch[1]) : null;
}

/**
 * Classifies Gemini API failures into sanitized categories for diagnostics
 * without leaking API keys, prompts, patient symptoms, or raw model responses.
 */
export function classifyGeminiError(err, context = {}) {
  if (context.missingConfig) return { category: "MISSING_CONFIG", status: null, retryable: false };
  if (context.invalidResponse) return { category: "INVALID_OR_TRUNCATED_RESPONSE", status: null, retryable: false };

  const status = extractHttpStatus(err);
  const msg = String(err?.message || "").toLowerCase();
  const code = String(err?.code || err?.cause?.code || "").toUpperCase();

  if (err?.name === "AbortError" || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT" || msg.includes("timeout") || msg.includes("timed out") || status === 408) {
    return { category: "TIMEOUT", status: status || 408, retryable: true };
  }
  if (status === 401 || status === 403 || msg.includes("api_key_invalid") || msg.includes("api key") || msg.includes("unauthenticated") || msg.includes("permission_denied") || msg.includes("permission denied")) {
    return { category: "AUTH_FAILURE", status, retryable: false };
  }
  if (status === 404 || msg.includes("is not found") || msg.includes("model not found") || msg.includes("not supported") || msg.includes("deprecated") || msg.includes("shut down") || msg.includes("has been retired")) {
    return { category: "UNSUPPORTED_MODEL", status: status || 404, retryable: false };
  }
  if (status === 429 || msg.includes("resource_exhausted") || msg.includes("resource exhausted") || msg.includes("quota") || msg.includes("rate limit")) {
    return { category: "RATE_LIMIT_OR_QUOTA", status: status || 429, retryable: true };
  }
  if (status === 400 || msg.includes("invalid_argument") || msg.includes("bad request")) {
    return { category: "INVALID_REQUEST", status: 400, retryable: false };
  }
  if (
    (status && status >= 500) ||
    ["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(code) ||
    msg.includes("overloaded") ||
    msg.includes("unavailable")
  ) {
    return { category: "SERVICE_ERROR", status, retryable: true };
  }

  return { category: "SERVICE_ERROR", status, retryable: false };
}

function parseRetrySeconds(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  const str = String(value).trim();
  if (!str) return null;
  const numeric = Number(str);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric;
  }
  const secMatch = str.match(/^(\d+(?:\.\d+)?)s$/i);
  if (secMatch) {
    return Number(secMatch[1]);
  }
  const dateMs = Date.parse(str);
  if (Number.isFinite(dateMs)) {
    const deltaSec = (dateMs - Date.now()) / 1000;
    return deltaSec > 0 ? deltaSec : null;
  }
  return null;
}

function extractRateLimitDelayMs(err) {
  const retryAfterRaw =
    err?.headers?.get?.("retry-after") ??
    err?.headers?.["retry-after"] ??
    err?.response?.headers?.["retry-after"];
  const headerSec = parseRetrySeconds(retryAfterRaw);
  if (headerSec !== null) {
    return Math.round(headerSec * 1000);
  }

  if (Array.isArray(err?.errorDetails)) {
    for (const detail of err.errorDetails) {
      const detailSec = parseRetrySeconds(detail?.retryDelay);
      if (detailSec !== null) {
        return Math.round(detailSec * 1000);
      }
    }
  }

  const msgMatch = String(err?.message || "").match(/retry in\s+(\d+(?:\.\d+)?)\s*s/i);
  if (msgMatch) {
    const sec = Number(msgMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.round(sec * 1000);
    }
  }

  return null;
}

function getRetryDelayInfo(err, attempt) {
  const guidedDelayMs = extractRateLimitDelayMs(err);
  if (guidedDelayMs !== null) {
    return { hasGuidance: true, delayMs: guidedDelayMs };
  }
  return {
    hasGuidance: false,
    delayMs: Math.min(MAX_RETRY_DELAY_MS, 250 * Math.pow(2, attempt)),
  };
}

function sleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

async function invokeWithTimeout(fn, timeoutMs) {
  const controller = new AbortController();
  let timer = null;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          const timeoutErr = new Error(`Gemini request timed out after ${timeoutMs}ms`);
          timeoutErr.name = "AbortError";
          timeoutErr.status = 408;
          reject(timeoutErr);
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Calls Gemini and requires strict structured JSON back. If the model, network,
 * timeout, or key fails for any reason, we NEVER throw up to the route handler —
 * booking flows must not break when the LLM fails. Instead we return a safe
 * deterministic fallback object marked with _aiFailed: true and _aiFailureReason.
 */
export async function callGeminiJSON(systemPrompt, userPrompt, fallback, schema, summaryType = "summary") {
  const model = getGeminiModel();
  const activeClient = getClient();
  if (!activeClient) {
    console.warn(`[llm] ${summaryType} fallback [category=MISSING_CONFIG, model=${model}]`);
    return { ...fallback, _aiFailed: true, _aiFailureReason: "MISSING_CONFIG" };
  }

  const timeoutMs = getTimeoutMs();
  const totalTimeoutMs = getTotalTimeoutMs();
  const deadlineMs = Date.now() + totalTimeoutMs;
  const maxRetries = getMaxRetries();
  const thinkingLevel = getGeminiThinkingLevel(model);
  let attempt = 0;

  while (true) {
    const remainingBudgetMs = deadlineMs - Date.now();
    if (remainingBudgetMs <= 0) {
      console.error(
        `[llm] ${summaryType} failed [category=TIMEOUT, model=${model}, status=408, attempts=${attempt}]`
      );
      return { ...fallback, _aiFailed: true, _aiFailureReason: "TIMEOUT" };
    }

    const attemptTimeoutMs = Math.min(timeoutMs, remainingBudgetMs);

    try {
      const response = await invokeWithTimeout(async (abortSignal) => {
        if (typeof activeClient.models?.generateContent === "function") {
          const httpOptions = {
            // Disable SDK-internal retries so llm.js controls retry count and overall deadline.
            retryOptions: { attempts: 1 },
          };
          // Google Gemini rejects X-Server-Timeout < 10s with HTTP 400; enforce shorter client deadlines via abortSignal only.
          if (attemptTimeoutMs >= MIN_GOOGLE_SERVER_TIMEOUT_MS) {
            httpOptions.timeout = attemptTimeoutMs;
          }

          const config = {
            systemInstruction: systemPrompt,
            responseMimeType: "application/json",
            maxOutputTokens: 4096,
            httpOptions,
            abortSignal,
          };
          if (thinkingLevel) {
            config.thinkingConfig = { thinkingLevel };
          }
          if (schema) {
            config.responseSchema = schema;
          }
          return activeClient.models.generateContent({
            model,
            contents: userPrompt,
            config,
          });
        }
        if (typeof activeClient.generateContent === "function") {
          return activeClient.generateContent({
            model,
            contents: userPrompt,
            systemInstruction: systemPrompt,
            generationConfig: { responseMimeType: "application/json", maxOutputTokens: 4096 },
            signal: abortSignal,
          });
        }
        throw new Error("Invalid Gemini client or mock interface");
      }, attemptTimeoutMs);

      const finishReason = response?.candidates?.[0]?.finishReason;
      const text = typeof response?.text === "function" ? response.text() : (response?.text || "");
      const cleaned = String(text).replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();

      if (!cleaned) {
        console.warn(
          `[llm] ${summaryType} failed [category=INVALID_OR_TRUNCATED_RESPONSE, model=${model}, finishReason=${finishReason || "empty"}, attempts=${attempt + 1}]`
        );
        return { ...fallback, _aiFailed: true, _aiFailureReason: "INVALID_OR_TRUNCATED_RESPONSE" };
      }

      const parsed = JSON.parse(cleaned);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        console.warn(
          `[llm] ${summaryType} failed [category=INVALID_OR_TRUNCATED_RESPONSE, model=${model}, finishReason=${finishReason || "invalid_shape"}, attempts=${attempt + 1}]`
        );
        return { ...fallback, _aiFailed: true, _aiFailureReason: "INVALID_OR_TRUNCATED_RESPONSE" };
      }

      return { ...parsed, _aiFailed: false };
    } catch (err) {
      const isParseError = err instanceof SyntaxError;
      const classification = classifyGeminiError(err, { invalidResponse: isParseError });

      if (classification.retryable && attempt < maxRetries) {
        const { delayMs } = getRetryDelayInfo(err, attempt);
        const budgetLeftMs = deadlineMs - Date.now();
        if (budgetLeftMs - delayMs >= 250) {
          attempt++;
          console.warn(
            `[llm] ${summaryType} retrying [category=${classification.category}, model=${model}, status=${classification.status ?? "none"}, retry=${attempt}/${maxRetries}]`
          );
          await sleep(delayMs);
          continue;
        }
      }

      console.error(
        `[llm] ${summaryType} failed [category=${classification.category}, model=${model}, status=${classification.status ?? "none"}, attempts=${attempt + 1}]`
      );
      return { ...fallback, _aiFailed: true, _aiFailureReason: classification.category };
    }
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
 * - It must return LOW/MEDIUM/HIGH urgency when assessed, or null when unavailable.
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
    urgency: null,
    chiefComplaint: typeof symptomText === "string" && symptomText.trim()
      ? symptomText.trim().slice(0, 140)
      : "No symptoms provided",
    suggestedQuestions: [
      "Could you describe when the symptoms started?",
      "Have you noticed anything that makes it better or worse?",
      "Are you currently taking any medication?",
    ],
  };

  const result = await callGeminiJSON(systemPrompt, userPrompt, fallback, preVisitSchema, "pre-visit");

  // Validate urgency strictly: unassessed/fallback or invalid values remain null
  result.urgency = result._aiFailed ? null : normalizeUrgency(result.urgency);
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
      "Your doctor has recorded notes from your visit. Please refer to your prescription and clinician notes for authoritative details, and contact the clinic if you have questions.",
    medicationSchedule: (prescription || []).map((p) => ({
      drug: p.drug,
      instructions: `${p.dose}, ${p.frequency}, for ${p.days} day(s)`,
    })),
    followUpSteps: ["Contact the clinic if symptoms persist or worsen."],
  };

  const result = await callGeminiJSON(systemPrompt, userPrompt, fallback, postVisitSchema, "post-visit");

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
