import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeUrgency,
  resolveEffectiveAiUrgency,
  classifyGeminiError,
  getGeminiModel,
  generatePreVisitSummary,
  generatePostVisitSummary,
  setGeminiClientMock,
} from '../src/services/llm.js';
import { standardGeminiMock } from './helpers.js';

describe('Phase 4: LLM & Urgency Tests (Gemini API)', () => {
  let originalApiKey;

  before(() => {
    originalApiKey = process.env.GEMINI_API_KEY;
  });

  after(() => {
    process.env.GEMINI_API_KEY = originalApiKey;
    setGeminiClientMock(standardGeminiMock);
  });

  beforeEach(() => {
    setGeminiClientMock(standardGeminiMock);
  });

  it('correctly normalizes valid, lowercase, and whitespace urgency values', () => {
    assert.equal(normalizeUrgency('LOW'), 'LOW');
    assert.equal(normalizeUrgency('MEDIUM'), 'MEDIUM');
    assert.equal(normalizeUrgency('HIGH'), 'HIGH');

    // Lowercase
    assert.equal(normalizeUrgency('low'), 'LOW');
    assert.equal(normalizeUrgency('medium'), 'MEDIUM');
    assert.equal(normalizeUrgency('high'), 'HIGH');

    // Whitespace
    assert.equal(normalizeUrgency('  HIGH  '), 'HIGH');
    assert.equal(normalizeUrgency('\nmedium\t'), 'MEDIUM');

    // Invalid or unsupported values must remain null (never invented as MEDIUM or LOW)
    assert.equal(normalizeUrgency('CRITICAL'), null);
    assert.equal(normalizeUrgency('EMERGENCY'), null);
    assert.equal(normalizeUrgency(''), null);
    assert.equal(normalizeUrgency(null), null);
    assert.equal(normalizeUrgency(undefined), null);
  });

  it('handles missing GEMINI_API_KEY: returns deterministic fallback and _aiFailed=true without making real API calls', async () => {
    setGeminiClientMock(null);
    delete process.env.GEMINI_API_KEY;
    try {
      const result = await generatePreVisitSummary('Persistent fever and body ache');
      assert.equal(result.urgency, null);
      assert.equal(result._aiFailed, true);
      assert.equal(result._aiFailureReason, 'MISSING_CONFIG');
      assert.ok(result.chiefComplaint.includes('Persistent fever'));
      assert.equal(result.suggestedQuestions.length, 3);
    } finally {
      process.env.GEMINI_API_KEY = originalApiKey;
      setGeminiClientMock(standardGeminiMock);
    }
  });

  it('handles valid structured JSON response from Gemini mock and _aiFailed=false', async () => {
    setGeminiClientMock({
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            urgency: 'HIGH',
            chiefComplaint: 'Acute chest pain radiating to left arm',
            suggestedQuestions: [
              'When did the pain start?',
              'Are you experiencing shortness of breath?',
              'Do you have a history of heart disease?',
            ],
          }),
        }),
      },
    });

    const result = await generatePreVisitSummary('Chest pain for 30 minutes');
    assert.equal(result.urgency, 'HIGH');
    assert.equal(result.chiefComplaint, 'Acute chest pain radiating to left arm');
    assert.equal(result.suggestedQuestions.length, 3);
    assert.equal(result._aiFailed, false);
  });

  it('handles markdown code fences in Gemini response', async () => {
    setGeminiClientMock({
      models: {
        generateContent: async () => ({
          text: '```json\n{"urgency": "low", "chiefComplaint": "Mild headache", "suggestedQuestions": ["Q1", "Q2", "Q3"]}\n```',
        }),
      },
    });

    const result = await generatePreVisitSummary('Mild headache after working');
    assert.equal(result.urgency, 'LOW');
    assert.equal(result.chiefComplaint, 'Mild headache');
    assert.equal(result._aiFailed, false);
  });

  it('gracefully falls back on malformed JSON, API failure, or rate limit without throwing', async () => {
    // 1. Malformed JSON
    setGeminiClientMock({
      models: {
        generateContent: async () => ({
          text: 'This is not valid JSON at all.',
        }),
      },
    });
    const malformedResult = await generatePreVisitSummary('Fever and cough');
    assert.equal(malformedResult.urgency, null);
    assert.equal(malformedResult._aiFailed, true);
    assert.equal(malformedResult._aiFailureReason, 'INVALID_OR_TRUNCATED_RESPONSE');
    assert.ok(malformedResult.chiefComplaint);
    assert.ok(malformedResult.suggestedQuestions.length >= 1);

    // 2. Gemini API Error (e.g. 500, Rate Limit)
    setGeminiClientMock({
      models: {
        generateContent: async () => {
          throw new Error('Gemini API 429 Resource Exhausted');
        },
      },
    });
    const errorResult = await generatePreVisitSummary('Sore throat');
    assert.equal(errorResult.urgency, null);
    assert.equal(errorResult._aiFailed, true);
    assert.equal(errorResult._aiFailureReason, 'RATE_LIMIT_OR_QUOTA');

    // 3. Post-visit summary fallback on error
    const postVisitResult = await generatePostVisitSummary('Patient has bronchitis', [{ drug: 'Amoxicillin', dose: '500mg', frequency: 'twice daily', days: 5 }]);
    assert.equal(postVisitResult._aiFailed, true);
    assert.ok(postVisitResult.summary);
    assert.ok(postVisitResult.medicationSchedule.length === 1);
  });

  it('successfully generates structured post-visit summary with Gemini mock', async () => {
    setGeminiClientMock({
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            summary: 'You were evaluated for acute bronchitis. Rest and hydration recommended along with your antibiotic course.',
            medicationSchedule: [
              { drug: 'Amoxicillin', instructions: '500mg twice daily with meals for 5 days' },
            ],
            followUpSteps: ['Return if fever exceeds 101F or breathing becomes difficult.'],
          }),
        }),
      },
    });

    const result = await generatePostVisitSummary('Acute bronchitis confirmed', [
      { drug: 'Amoxicillin', dose: '500mg', frequency: 'twice daily', days: 5 },
    ]);
    assert.equal(result._aiFailed, false);
    assert.ok(result.summary.includes('bronchitis'));
    assert.equal(result.medicationSchedule.length, 1);
    assert.equal(result.medicationSchedule[0].drug, 'Amoxicillin');
    assert.equal(result.followUpSteps.length, 1);
  });

  it('keeps urgency null when Gemini returns an unsupported urgency string', async () => {
    setGeminiClientMock({
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            urgency: 'CRITICAL_UNKNOWN',
            chiefComplaint: 'Severe dizziness',
            suggestedQuestions: ['When did dizziness begin?'],
          }),
        }),
      },
    });

    const result = await generatePreVisitSummary('Dizzy since morning');
    assert.equal(result._aiFailed, false);
    assert.equal(result.urgency, null);
    assert.equal(result.chiefComplaint, 'Severe dizziness');
  });

  it('enforces bounded timeout and limited transient retries without retrying permanent failures', async () => {
    const origTimeout = process.env.GEMINI_TIMEOUT_MS;
    const origRetries = process.env.GEMINI_MAX_RETRIES;
    process.env.GEMINI_TIMEOUT_MS = '500';
    process.env.GEMINI_MAX_RETRIES = '2';

    try {
      // 1. Transient 503 succeeds on 2nd attempt
      let transientCalls = 0;
      setGeminiClientMock({
        models: {
          generateContent: async () => {
            transientCalls++;
            if (transientCalls === 1) {
              const err = new Error('503 Service Unavailable');
              err.status = 503;
              throw err;
            }
            return {
              text: JSON.stringify({
                urgency: 'LOW',
                chiefComplaint: 'Mild seasonal allergy',
                suggestedQuestions: ['Any known allergens?'],
              }),
            };
          },
        },
      });
      const recovered = await generatePreVisitSummary('Sneezing and itchy eyes');
      assert.equal(transientCalls, 2);
      assert.equal(recovered._aiFailed, false);
      assert.equal(recovered.urgency, 'LOW');

      // 2. Permanent 401 auth failure is NOT retried (strictly 1 attempt)
      let authCalls = 0;
      setGeminiClientMock({
        models: {
          generateContent: async () => {
            authCalls++;
            const err = new Error('API_KEY_INVALID');
            err.status = 401;
            throw err;
          },
        },
      });
      const authFailed = await generatePreVisitSummary('Headache');
      assert.equal(authCalls, 1);
      assert.equal(authFailed._aiFailed, true);
      assert.equal(authFailed._aiFailureReason, 'AUTH_FAILURE');
      assert.equal(authFailed.urgency, null);

      // 3. Permanent 404 unsupported model is NOT retried (strictly 1 attempt)
      let modelCalls = 0;
      setGeminiClientMock({
        models: {
          generateContent: async () => {
            modelCalls++;
            const err = new Error('Model is not found');
            err.status = 404;
            throw err;
          },
        },
      });
      const modelFailed = await generatePreVisitSummary('Cough');
      assert.equal(modelCalls, 1);
      assert.equal(modelFailed._aiFailed, true);
      assert.equal(modelFailed._aiFailureReason, 'UNSUPPORTED_MODEL');

      // 4. Slow request aborts at bounded timeout and triggers fallback cleanly
      let slowCalls = 0;
      setGeminiClientMock({
        models: {
          generateContent: async () => {
            slowCalls++;
            await new Promise((r) => setTimeout(r, 1500));
            return { text: '{}' };
          },
        },
      });
      const timedOut = await generatePreVisitSummary('Backache');
      assert.equal(slowCalls, 3); // initial + 2 retries
      assert.equal(timedOut._aiFailed, true);
      assert.equal(timedOut._aiFailureReason, 'TIMEOUT');
      assert.equal(timedOut.urgency, null);

      // 5. Alternative client.generateContent branch uses getGeminiModel() cleanly (no ReferenceError)
      let seenModel = null;
      setGeminiClientMock({
        generateContent: async ({ model }) => {
          seenModel = model;
          return {
            text: JSON.stringify({
              urgency: 'MEDIUM',
              chiefComplaint: 'Knee pain',
              suggestedQuestions: ['Was there an injury?'],
            }),
          };
        },
      });
      const altResult = await generatePreVisitSummary('Knee pain');
      assert.equal(seenModel, getGeminiModel());
      assert.equal(altResult._aiFailed, false);
      assert.equal(altResult.urgency, 'MEDIUM');
    } finally {
      if (origTimeout === undefined) delete process.env.GEMINI_TIMEOUT_MS;
      else process.env.GEMINI_TIMEOUT_MS = origTimeout;
      if (origRetries === undefined) delete process.env.GEMINI_MAX_RETRIES;
      else process.env.GEMINI_MAX_RETRIES = origRetries;
      setGeminiClientMock(standardGeminiMock);
    }
  });

  it('resolveEffectiveAiUrgency ignores legacy MEDIUM urgency on historical _aiFailed=true records and error classifier categorizes errors', () => {
    assert.equal(resolveEffectiveAiUrgency({ urgency: 'MEDIUM', _aiFailed: true }, 'MEDIUM'), null);
    assert.equal(resolveEffectiveAiUrgency({ urgency: 'HIGH', _aiFailed: false }, 'HIGH'), 'HIGH');
    assert.equal(resolveEffectiveAiUrgency(null, 'LOW'), 'LOW');
    assert.equal(resolveEffectiveAiUrgency(null, null), null);
    assert.equal(classifyGeminiError({ status: 403, message: 'Permission denied' }).category, 'AUTH_FAILURE');
    assert.equal(classifyGeminiError({ status: 404, message: 'Model deprecated' }).category, 'UNSUPPORTED_MODEL');
    assert.equal(classifyGeminiError({ status: 429, message: 'RESOURCE_EXHAUSTED' }).category, 'RATE_LIMIT_OR_QUOTA');
  });
});
