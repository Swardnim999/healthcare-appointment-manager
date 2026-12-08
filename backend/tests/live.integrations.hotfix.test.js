import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import prisma, { getDatabaseUrl } from "../src/utils/db.js";
import {
  startTestServer,
  getTestFixtures,
  resetDatabase,
  standardGeminiMock,
  getFutureClinicDateStr,
} from "./helpers.js";
import { getDoctorScheduleSlots } from "../src/routes/doctors.js";
import {
  generatePreVisitSummary,
  generatePostVisitSummary,
  getGeminiThinkingLevel,
  setGeminiClientMock,
} from "../src/services/llm.js";
import {
  BREVO_API_ENDPOINT,
  extractVerificationTokenFromBody,
  getEmailTransportProvider,
  getTransporter,
  isEmailTransportConfigured,
  parseEmailSender,
  retryFailedEmails,
  sendEmailDetailed,
  setEmailTransportMock,
} from "../src/services/email.js";
import { validateEnv } from "../src/config/env.js";

const ENV_KEYS = [
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "GEMINI_TIMEOUT_MS",
  "GEMINI_TOTAL_TIMEOUT_MS",
  "GEMINI_MAX_RETRIES",
  "GEMINI_THINKING_LEVEL",
  "BREVO_API_KEY",
  "EMAIL_FROM",
  "EMAIL_TIMEOUT_MS",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASS",
];

function snapshotEnv() {
  const saved = {};
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  return saved;
}

function restoreEnv(saved) {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
}

describe("Live Integration Hotfix: Gemini Deadline Compatibility & Brevo HTTPS Email", () => {
  let testEnv;
  let fixtures;
  let savedEnv;
  let origFetch;

  before(async () => {
    const dbUrl = getDatabaseUrl();
    assert.ok(dbUrl && dbUrl.includes("schema=vitalis_test"), `Tests must run on isolated vitalis_test schema, got: ${dbUrl}`);
    origFetch = globalThis.fetch;
    testEnv = await startTestServer();
    fixtures = await getTestFixtures();
  });

  beforeEach(async () => {
    savedEnv = snapshotEnv();
    globalThis.fetch = origFetch;
    await resetDatabase();
    setGeminiClientMock(standardGeminiMock);
    setEmailTransportMock({ sendMail: async () => ({ messageId: "test-mock-mail-id" }) });
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    restoreEnv(savedEnv);
    setGeminiClientMock(standardGeminiMock);
    setEmailTransportMock({ sendMail: async () => ({ messageId: "test-mock-mail-id" }) });
  });

  after(async () => {
    globalThis.fetch = origFetch;
    if (testEnv) await testEnv.close();
    await prisma.$disconnect();
  });

  it("1. Gemini deadline safety: defaults to 20s and never emits SDK server timeout < 10s while keeping client cancellation", async () => {
    delete process.env.GEMINI_TIMEOUT_MS;
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_THINKING_LEVEL;

    const capturedConfigs = [];
    setGeminiClientMock({
      models: {
        generateContent: async (req) => {
          capturedConfigs.push(req);
          return {
            text: () => JSON.stringify({
              urgency: "LOW",
              chiefComplaint: "Mild synthetic headache",
              suggestedQuestions: ["Q1", "Q2", "Q3"],
            }),
          };
        },
      },
    });

    const defaultRes = await generatePreVisitSummary("Mild synthetic headache");
    assert.equal(defaultRes._aiFailed, false);
    assert.equal(defaultRes.urgency, "LOW");
    assert.equal(capturedConfigs[0].config.httpOptions.timeout, 20000);
    assert.deepEqual(capturedConfigs[0].config.httpOptions.retryOptions, { attempts: 1 });
    assert.deepEqual(capturedConfigs[0].config.thinkingConfig, { thinkingLevel: "LOW" });

    // Short client timeout (<10s) must omit httpOptions.timeout (no X-Server-Timeout < 10s) yet abort client-side
    process.env.GEMINI_TIMEOUT_MS = "500";
    process.env.GEMINI_MAX_RETRIES = "0";
    let shortConfig = null;
    setGeminiClientMock({
      models: {
        generateContent: async (req) => {
          shortConfig = req.config;
          return new Promise((_, reject) => {
            req.config.abortSignal?.addEventListener("abort", () => {
              const abortErr = new Error("Aborted");
              abortErr.name = "AbortError";
              reject(abortErr);
            });
          });
        },
      },
    });

    const started = Date.now();
    const shortRes = await generatePreVisitSummary("Delayed test symptom");
    const elapsed = Date.now() - started;
    assert.equal(shortConfig.httpOptions.timeout, undefined);
    assert.deepEqual(shortConfig.httpOptions.retryOptions, { attempts: 1 });
    assert.equal(shortRes._aiFailed, true);
    assert.equal(shortRes._aiFailureReason, "TIMEOUT");
    assert.ok(elapsed >= 450 && elapsed < 2000, `Expected ~500ms client timeout, got ${elapsed}ms`);
  });

  it("2. Gemini thinking level selection does not blindly assume all Gemini 3 models support identical config", () => {
    delete process.env.GEMINI_THINKING_LEVEL;
    assert.equal(getGeminiThinkingLevel("gemini-3.8-flash"), "LOW");
    assert.equal(getGeminiThinkingLevel("gemini-3.8-flash-preview"), "LOW");
    assert.equal(getGeminiThinkingLevel("gemini-3.6-flash"), null);
    assert.equal(getGeminiThinkingLevel("gemini-2.5-flash"), null);

    process.env.GEMINI_THINKING_LEVEL = "NONE";
    assert.equal(getGeminiThinkingLevel("gemini-3.8-flash"), null);

    process.env.GEMINI_THINKING_LEVEL = "MEDIUM";
    assert.equal(getGeminiThinkingLevel("gemini-3.6-flash"), "MEDIUM");
  });

  it("3. Gemini overall operation deadline respects rate-limit guidance within budget and skips impossible backoffs", async () => {
    process.env.GEMINI_TIMEOUT_MS = "2000";
    process.env.GEMINI_TOTAL_TIMEOUT_MS = "1500";
    process.env.GEMINI_MAX_RETRIES = "2";
    process.env.GEMINI_MODEL = "gemini-3.8-flash";

    // Rate limit asking for 30s retry exceeds 1.5s budget -> fails fast with 1 attempt
    let longCalls = 0;
    setGeminiClientMock({
      models: {
        generateContent: async () => {
          longCalls++;
          const err = new Error("Resource exhausted. Please retry in 30s.");
          err.status = 429;
          throw err;
        },
      },
    });

    const startLong = Date.now();
    const longRes = await generatePostVisitSummary("Synthetic notes", [{ drug: "Ibuprofen", dose: "200mg", frequency: "once daily", days: 2 }]);
    assert.equal(longCalls, 1);
    assert.equal(longRes._aiFailed, true);
    assert.equal(longRes._aiFailureReason, "RATE_LIMIT_OR_QUOTA");
    assert.ok(Date.now() - startLong < 1000, "Must not sleep past overall deadline");

    // Rate limit asking for 0.25s fits within 1.5s budget -> waits and recovers
    let shortCalls = 0;
    setGeminiClientMock({
      models: {
        generateContent: async () => {
          shortCalls++;
          if (shortCalls === 1) {
            const err = new Error("Rate limited");
            err.status = 429;
            err.headers = { "retry-after": "0.25" };
            throw err;
          }
          return {
            text: () => JSON.stringify({
              summary: "Synthetic recovery plan.",
              medicationSchedule: [{ drug: "Ibuprofen", instructions: "200mg once daily" }],
              followUpSteps: ["Follow up in 3 days"],
            }),
          };
        },
      },
    });

    const recovered = await generatePostVisitSummary("Synthetic notes", [{ drug: "Ibuprofen", dose: "200mg", frequency: "once daily", days: 2 }]);
    assert.equal(shortCalls, 2);
    assert.equal(recovered._aiFailed, false);
    assert.equal(recovered.summary, "Synthetic recovery plan.");
  });

  it("4. Brevo HTTPS payload, provider acceptance vs rejection vs rate-limit vs timeout, missing config, and no SMTP fallback", async () => {
    setEmailTransportMock(null);

    // Unconfigured check
    delete process.env.BREVO_API_KEY;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    assert.equal(getEmailTransportProvider(), "UNCONFIGURED");
    assert.equal(isEmailTransportConfigured(), false);
    const unconfiguredOutcome = await sendEmailDetailed({
      to: "patient@examplehealth.org",
      subject: "Unconfigured Check",
      text: "Hello",
      type: "BOOKING_CONFIRMATION",
    });
    assert.equal(unconfiguredOutcome.ok, true);
    assert.equal(unconfiguredOutcome.status, "UNCONFIGURED");
    assert.equal(unconfiguredOutcome.transportAccepted, false);

    // Configure BOTH Brevo and unreachable SMTP to prove Brevo is exclusive and NEVER falls back to SMTP
    process.env.BREVO_API_KEY = "xkeysib-test-secret-never-log";
    process.env.EMAIL_FROM = 'Vitalis Health <clinic@verifiedhealth.org>';
    process.env.EMAIL_TIMEOUT_MS = "300";
    process.env.SMTP_HOST = "127.0.0.1";
    process.env.SMTP_PORT = "1";
    process.env.SMTP_USER = "blocked-smtp-user";
    process.env.SMTP_PASS = "blocked-smtp-pass";

    assert.equal(getEmailTransportProvider(), "BREVO");
    assert.equal(isEmailTransportConfigured(), true);
    assert.equal(validateEnv().emailConfigured, true);
    assert.deepEqual(parseEmailSender(process.env.EMAIL_FROM), {
      name: "Vitalis Health",
      email: "clinic@verifiedhealth.org",
    });

    // 4a. Brevo Acceptance (HTTP 201)
    let brevoCall = null;
    globalThis.fetch = async (url, init) => {
      if (String(url) === BREVO_API_ENDPOINT) {
        brevoCall = { url, method: init.method, headers: init.headers, body: JSON.parse(init.body) };
        return new Response(JSON.stringify({ messageId: "<brevo-msg-123@brevo>" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      return origFetch(url, init);
    };

    const acceptedOutcome = await sendEmailDetailed({
      to: "patient@examplehealth.org",
      subject: "Appointment Confirmed",
      text: "Confirmed slot.",
      type: "BOOKING_CONFIRMATION",
    });
    assert.equal(acceptedOutcome.ok, true);
    assert.equal(acceptedOutcome.status, "ACCEPTED");
    assert.equal(acceptedOutcome.transportAccepted, true);
    assert.equal(acceptedOutcome.provider, "BREVO");
    assert.equal(brevoCall.method, "POST");
    assert.equal(brevoCall.headers["api-key"], "xkeysib-test-secret-never-log");
    assert.deepEqual(brevoCall.body, {
      sender: { name: "Vitalis Health", email: "clinic@verifiedhealth.org" },
      to: [{ email: "patient@examplehealth.org" }],
      subject: "Appointment Confirmed",
      textContent: "Confirmed slot.",
    });

    // 4b. Brevo Permanent Rejection (HTTP 401/400) -> NOT queued for retry, NEVER falls back to SMTP
    globalThis.fetch = async (url, init) => {
      if (String(url) === BREVO_API_ENDPOINT) {
        return new Response(JSON.stringify({ code: "unauthorized", message: "Key not found" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      return origFetch(url, init);
    };

    const permanentOutcome = await sendEmailDetailed({
      to: "patient@examplehealth.org",
      subject: "Verify Account",
      text: "Visit https://example.com/verify-email?token=supersecrettoken123",
      type: "EMAIL_VERIFICATION",
    });
    assert.equal(permanentOutcome.ok, false);
    assert.equal(permanentOutcome.status, "FAILED");
    assert.equal(permanentOutcome.queuedForRetry, false);
    assert.equal(permanentOutcome.failureCategory, "PERMANENT_REJECTION");
    const permLog = await prisma.emailLog.findUnique({ where: { id: permanentOutcome.logId } });
    assert.equal(permLog.status, "FAILED");
    assert.ok(!permLog.lastError.includes("xkeysib-test-secret-never-log"));
    assert.ok(!permLog.lastError.includes("supersecrettoken123"));

    // 4c. Brevo Rate Limit (HTTP 429) -> queued for retry
    globalThis.fetch = async (url, init) => {
      if (String(url) === BREVO_API_ENDPOINT) {
        return new Response(JSON.stringify({ message: "Too many requests" }), { status: 429 });
      }
      return origFetch(url, init);
    };
    const rateLimited = await sendEmailDetailed({
      to: "patient@examplehealth.org",
      subject: "Rate Limit Check",
      text: "Hello",
      type: "BOOKING_CONFIRMATION",
    });
    assert.equal(rateLimited.ok, false);
    assert.equal(rateLimited.status, "QUEUED_FOR_RETRY");
    assert.equal(rateLimited.queuedForRetry, true);
    assert.equal(rateLimited.failureCategory, "RATE_LIMIT");

    // 4d. Brevo Overall HTTPS Timeout -> bounded by EMAIL_TIMEOUT_MS & marked AMBIGUOUS_TIMEOUT (never blind retry)
    globalThis.fetch = async (url, init) => {
      if (String(url) === BREVO_API_ENDPOINT) {
        return new Promise((_, reject) => {
          init.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      }
      return origFetch(url, init);
    };

    const timeoutStart = Date.now();
    const timeoutOutcome = await sendEmailDetailed({
      to: "patient@examplehealth.org",
      subject: "Timeout Check",
      text: "Hello",
      type: "BOOKING_CONFIRMATION",
    });
    const timeoutElapsed = Date.now() - timeoutStart;
    assert.ok(timeoutElapsed >= 250 && timeoutElapsed < 1500, `Expected ~300ms email timeout, got ${timeoutElapsed}ms`);
    assert.equal(timeoutOutcome.ok, false);
    assert.equal(timeoutOutcome.status, "FAILED");
    assert.equal(timeoutOutcome.queuedForRetry, false);
    assert.equal(timeoutOutcome.failureCategory, "AMBIGUOUS_TIMEOUT");

    // Verify retryFailedEmails skips permanent rejection & ambiguous timeout & synthetic @clinic.test,
    // while retrying legitimate rate-limited entry when Brevo recovers
    const synthLog = await prisma.emailLog.create({
      data: {
        toEmail: "patient@clinic.test",
        subject: "Synthetic Email",
        body: "Should never hit Brevo",
        type: "BOOKING_CONFIRMATION",
        status: "FAILED",
        attempts: 1,
      },
    });

    const retriedRecipients = [];
    globalThis.fetch = async (url, init) => {
      if (String(url) === BREVO_API_ENDPOINT) {
        const payload = JSON.parse(init.body);
        retriedRecipients.push(payload.to[0].email);
        return new Response(JSON.stringify({ messageId: "<retry-ok>" }), { status: 201 });
      }
      return origFetch(url, init);
    };

    await retryFailedEmails();
    assert.deepEqual(retriedRecipients, ["patient@examplehealth.org"]);
    const [synthAfter, permAfter, timeoutAfter] = await Promise.all([
      prisma.emailLog.findUnique({ where: { id: synthLog.id } }),
      prisma.emailLog.findUnique({ where: { id: permanentOutcome.logId } }),
      prisma.emailLog.findUnique({ where: { id: timeoutOutcome.logId } }),
    ]);
    assert.equal(synthAfter.status, "EXPIRED");
    // Permanent rejections and ambiguous timeouts must remain FAILED (distinguishable from EXPIRED) and unretried
    assert.equal(permAfter.status, "FAILED");
    assert.equal(permAfter.attempts, 1);
    assert.equal(timeoutAfter.status, "FAILED");
    assert.equal(timeoutAfter.attempts, 1);

    // Transport-level safeguard: direct getTransporter().sendMail() on both real adapters refuses synthetic addresses
    let fetchCalledForSynth = false;
    globalThis.fetch = async (url, init) => {
      if (String(url) === BREVO_API_ENDPOINT) {
        fetchCalledForSynth = true;
        return new Response("{}", { status: 201 });
      }
      return origFetch(url, init);
    };
    await assert.rejects(
      () => getTransporter().sendMail({ from: process.env.EMAIL_FROM, to: "dr.rao@clinic.test", subject: "x", text: "y" }),
      /synthetic test recipient address blocked/i
    );
    assert.equal(fetchCalledForSynth, false);

    delete process.env.BREVO_API_KEY;
    assert.equal(getEmailTransportProvider(), "SMTP");
    await assert.rejects(
      () => getTransporter().sendMail({ from: process.env.EMAIL_FROM, to: "patient@clinic.test", subject: "x", text: "y" }),
      /synthetic test recipient address blocked/i
    );
  });

  it("5. Queued stale verification emails, expired reminders & concurrent retry claiming protection", async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const expiredVerifUser = await prisma.user.create({
      data: {
        name: "Unverified Old",
        email: `olduser-${suffix}@examplehealth.org`,
        passwordHash: "hash",
        role: "PATIENT",
        isEmailVerified: false,
      },
    });
    const verifiedUser = await prisma.user.create({
      data: {
        name: "Already Verified",
        email: `verified-${suffix}@examplehealth.org`,
        passwordHash: "hash",
        role: "PATIENT",
        isEmailVerified: true,
      },
    });
    await prisma.emailVerificationToken.create({
      data: {
        token: "valid-unused-token-for-fresh-check",
        userId: verifiedUser.id,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });

    const staleVerifLog = await prisma.emailLog.create({
      data: {
        toEmail: expiredVerifUser.email,
        subject: "Verify",
        body: "Verify",
        type: "EMAIL_VERIFICATION",
        status: "FAILED",
        attempts: 1,
        createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      },
    });
    const alreadyVerifiedLog = await prisma.emailLog.create({
      data: {
        toEmail: verifiedUser.email,
        subject: "Verify",
        body: "Verify",
        type: "EMAIL_VERIFICATION",
        status: "FAILED",
        attempts: 1,
      },
    });
    const staleMedLog = await prisma.emailLog.create({
      data: {
        toEmail: "med@examplehealth.org",
        subject: "Medication Reminder",
        body: "Take pill",
        type: "REMINDER",
        status: "FAILED",
        attempts: 1,
        createdAt: new Date(Date.now() - 120 * 60 * 1000),
      },
    });
    const validClaimTarget = await prisma.emailLog.create({
      data: {
        toEmail: "valid.retry@examplehealth.org",
        subject: "Valid Notice",
        body: "Body",
        type: "CONSULTATION_COMPLETED",
        status: "FAILED",
        attempts: 1,
      },
    });

    let sentCalls = 0;
    setEmailTransportMock({
      sendMail: async () => {
        sentCalls++;
        await new Promise((r) => setTimeout(r, 30));
        return { messageId: `mock-${sentCalls}` };
      },
    });

    await Promise.all([retryFailedEmails(), retryFailedEmails()]);
    assert.equal(sentCalls, 1);

    const [staleV, alreadyV, staleM, validR] = await Promise.all([
      prisma.emailLog.findUnique({ where: { id: staleVerifLog.id } }),
      prisma.emailLog.findUnique({ where: { id: alreadyVerifiedLog.id } }),
      prisma.emailLog.findUnique({ where: { id: staleMedLog.id } }),
      prisma.emailLog.findUnique({ where: { id: validClaimTarget.id } }),
    ]);
    assert.equal(staleV.status, "EXPIRED");
    assert.equal(alreadyV.status, "EXPIRED");
    assert.equal(staleM.status, "EXPIRED");
    assert.equal(validR.status, "SENT");
    assert.equal(validR.attempts, 2);
  });

  it("6. Concurrent patient/doctor emails across confirm/reschedule/cancel preserve booking & per-recipient outcomes even on partial/AI failure", async () => {
    const slots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(3, 8));
    const slot1 = new Date(slots[0]).toISOString();
    const slot2 = new Date(slots[1]).toISOString();

    const holdRes = await fetch(`${testEnv.baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slot1 }),
    });
    assert.equal(holdRes.status, 201);
    const { appointmentId } = await holdRes.json();

    // Force Gemini failure AND slow partial email (patient fails transiently after 220ms, doctor succeeds after 220ms)
    setGeminiClientMock({
      models: {
        generateContent: async () => {
          const err = new Error("Service Unavailable");
          err.status = 503;
          throw err;
        },
      },
    });
    process.env.GEMINI_MAX_RETRIES = "0";

    // Concurrency barrier: proves both emails enter sendMail before either finishes (deadlocks/times out if sequential)
    function makeConcurrentEmailMock() {
      let entered = 0;
      let maxConcurrent = 0;
      let releaseBoth;
      const bothEntered = new Promise((res) => {
        releaseBoth = res;
      });
      return {
        getMaxConcurrent: () => maxConcurrent,
        mock: {
          sendMail: async ({ to }) => {
            entered += 1;
            maxConcurrent = Math.max(maxConcurrent, entered);
            if (entered >= 2) releaseBoth();
            await Promise.race([
              bothEntered,
              new Promise((r) => setTimeout(r, 3000)),
            ]);
            entered -= 1;
            if (to === fixtures.patient1.email) {
              throw new Error("Simulated patient transport failure");
            }
            return { messageId: "doc-ok" };
          },
        },
      };
    }

    let barrier = makeConcurrentEmailMock();
    setEmailTransportMock(barrier.mock);

    const confirmRes = await fetch(`${testEnv.baseUrl}/appointments/${appointmentId}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ symptomText: "Persistent cough for 2 days" }),
    });

    assert.equal(confirmRes.status, 200);
    const confirmed = await confirmRes.json();
    assert.equal(confirmed.status, "BOOKED");
    assert.equal(confirmed.urgency, null);
    assert.equal(confirmed.preVisitSummary._aiFailed, true);
    assert.equal(confirmed.integrations.email.status, "PARTIAL");
    assert.equal(confirmed.integrations.email.patient.status, "QUEUED_FOR_RETRY");
    assert.equal(confirmed.integrations.email.doctor.status, "ACCEPTED");
    assert.equal(barrier.getMaxConcurrent(), 2, "Patient & doctor confirm emails must run concurrently");

    // Reschedule runs patient & doctor emails concurrently too
    barrier = makeConcurrentEmailMock();
    setEmailTransportMock(barrier.mock);
    const reschedRes = await fetch(`${testEnv.baseUrl}/appointments/${appointmentId}/reschedule`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ newSlotStart: slot2 }),
    });
    assert.equal(reschedRes.status, 200);
    const rescheduled = await reschedRes.json();
    assert.equal(rescheduled.integrations.email.status, "PARTIAL");
    assert.equal(barrier.getMaxConcurrent(), 2, "Patient & doctor reschedule emails must run concurrently");

    // Cancel runs patient & doctor emails concurrently too
    barrier = makeConcurrentEmailMock();
    setEmailTransportMock(barrier.mock);
    const cancelRes = await fetch(`${testEnv.baseUrl}/appointments/${appointmentId}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ reason: "Schedule conflict" }),
    });
    assert.equal(cancelRes.status, 200);
    const cancelled = await cancelRes.json();
    assert.equal(cancelled.integrations.email.status, "PARTIAL");
    assert.equal(barrier.getMaxConcurrent(), 2, "Patient & doctor cancel emails must run concurrently");
  });

  it("7. Auth registration sends verification email cleanly via configured Brevo transport without breaking on failure", async () => {
    setEmailTransportMock(null);
    process.env.BREVO_API_KEY = "xkeysib-test-reg";
    process.env.EMAIL_FROM = "Vitalis Health <clinic@verifiedhealth.org>";
    const regEmail = `newpatient-${Date.now()}-${Math.floor(Math.random() * 10000)}@examplehealth.org`;

    let sentTo = null;
    let sentSubject = null;
    globalThis.fetch = async (url, init) => {
      if (String(url) === BREVO_API_ENDPOINT) {
        const body = JSON.parse(init.body);
        sentTo = body.to[0].email;
        sentSubject = body.subject;
        return new Response(JSON.stringify({ messageId: "<reg-ok>" }), { status: 201 });
      }
      return origFetch(url, init);
    };

    const regRes = await fetch(`${testEnv.baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Verification Test Patient",
        email: regEmail,
        password: "Password@123",
      }),
    });
    assert.equal(regRes.status, 201);
    assert.equal(sentTo, regEmail);
    assert.equal(sentSubject, "Verify your Vitalis Health account");
  });

  it("8. Verification email retry checks exact embedded token: suppresses obsolete/expired/malformed tokens while retrying valid tokens", async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const userEmail = `tokentest-${suffix}@examplehealth.org`;
    const user = await prisma.user.create({
      data: {
        name: "Token Lifecycle User",
        email: userEmail,
        passwordHash: "hash",
        role: "PATIENT",
        isEmailVerified: false,
      },
    });

    const obsoleteTokenA = `obsolete-token-a-${suffix}`;
    const validTokenB = `valid-token-b-${suffix}-UUID_safe`;
    const expiredTokenC = `expired-token-c-${suffix}`;

    await prisma.emailVerificationToken.createMany({
      data: [
        { token: obsoleteTokenA, userId: user.id, used: true, expiresAt: new Date(Date.now() + 3600_000) },
        { token: validTokenB, userId: user.id, used: false, expiresAt: new Date(Date.now() + 3600_000) },
        { token: expiredTokenC, userId: user.id, used: false, expiresAt: new Date(Date.now() - 60_000) },
      ],
    });

    assert.equal(extractVerificationTokenFromBody(`Verify: http://localhost:5173/verify-email?token=${validTokenB}`), validTokenB);
    assert.equal(extractVerificationTokenFromBody("Verify: https://[bad-url/verify-email?token=abc"), null);
    assert.equal(extractVerificationTokenFromBody("Verify: http://localhost:5173/verify-email?token="), null);

    const logObsolete = await prisma.emailLog.create({
      data: {
        toEmail: userEmail,
        subject: "Verify",
        body: `Click http://localhost:5173/verify-email?token=${obsoleteTokenA}`,
        type: "EMAIL_VERIFICATION",
        status: "FAILED",
        attempts: 1,
      },
    });
    const logExpired = await prisma.emailLog.create({
      data: {
        toEmail: userEmail,
        subject: "Verify",
        body: `Click http://localhost:5173/verify-email?token=${expiredTokenC}`,
        type: "EMAIL_VERIFICATION",
        status: "FAILED",
        attempts: 1,
      },
    });
    const logMalformed = await prisma.emailLog.create({
      data: {
        toEmail: userEmail,
        subject: "Verify",
        body: "Click https://[malformed/verify-email?token=abc",
        type: "EMAIL_VERIFICATION",
        status: "FAILED",
        attempts: 1,
      },
    });
    const logValid = await prisma.emailLog.create({
      data: {
        toEmail: userEmail,
        subject: "Verify",
        body: `Click http://localhost:5173/verify-email?token=${validTokenB}`,
        type: "EMAIL_VERIFICATION",
        status: "FAILED",
        attempts: 1,
      },
    });

    const sentBodies = [];
    setEmailTransportMock({
      sendMail: async ({ text }) => {
        sentBodies.push(text);
        return { messageId: "ok-valid-token" };
      },
    });

    await retryFailedEmails();

    assert.equal(sentBodies.length, 1);
    assert.ok(sentBodies[0].includes(validTokenB));

    const [aAfter, cAfter, mAfter, bAfter] = await Promise.all([
      prisma.emailLog.findUnique({ where: { id: logObsolete.id } }),
      prisma.emailLog.findUnique({ where: { id: logExpired.id } }),
      prisma.emailLog.findUnique({ where: { id: logMalformed.id } }),
      prisma.emailLog.findUnique({ where: { id: logValid.id } }),
    ]);

    assert.equal(aAfter.status, "EXPIRED", "Obsolete Token A must NOT be retried even while valid Token B exists");
    assert.equal(cAfter.status, "EXPIRED", "Expired Token C must be suppressed");
    assert.equal(mAfter.status, "EXPIRED", "Malformed verification link must be suppressed");
    assert.equal(bAfter.status, "SENT", "Valid Token B remains eligible and succeeds");
  });
});
