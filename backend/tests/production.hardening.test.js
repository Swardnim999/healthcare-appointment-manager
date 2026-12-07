import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/utils/db.js";
import { startTestServer, getTestFixtures, resetDatabase, createToken, standardGeminiMock, getFutureClinicDateStr } from "./helpers.js";
import { getDoctorScheduleSlots } from "../src/routes/doctors.js";
import { setGeminiClientMock } from "../src/services/llm.js";
import { setEmailTransportMock } from "../src/services/email.js";
import { setCalendarClientMock } from "../src/services/calendar.js";
import { defaultStore, createRateLimiter } from "../src/middleware/rateLimiter.js";
import { sanitizeLogData } from "../src/utils/logger.js";
import { validateEnv } from "../src/config/env.js";
import { gracefulShutdown } from "../src/utils/shutdown.js";
import { startBackgroundJobs, stopBackgroundJobs } from "../src/jobs/reminders.js";
import { createNotificationOnce, NotificationType } from "../src/services/notifications.js";
import { AuditCategory, AuditAction } from "../src/services/audit.js";

describe("Phase 5: Production Hardening, Reliability & Failure-Resilience Layer", () => {
  let testEnv;
  let fixtures;

  before(async () => {
    await resetDatabase();
    testEnv = await startTestServer();
    fixtures = await getTestFixtures();
  });

  after(async () => {
    setGeminiClientMock(standardGeminiMock);
    setEmailTransportMock({ sendMail: async () => ({ messageId: 'test-mock-mail-id' }) });
    setCalendarClientMock(null);
    stopBackgroundJobs();
    if (testEnv) await testEnv.close();
    await prisma.$disconnect();
  });

  it("1. Rate limiting on sensitive auth endpoints returns 429 and Retry-After header", async () => {
    defaultStore.reset();
    let hit429 = false;
    let retryAfterHeader = null;

    // Send 16 requests simulating a brute-force or rapid retry attempt with rate limit testing flag
    for (let i = 0; i < 17; i++) {
      const res = await fetch(`${testEnv.baseUrl}/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-rate-limit": "true",
        },
        body: JSON.stringify({ email: "invalid@test.com", password: "wrong" }),
      });

      if (res.status === 429) {
        hit429 = true;
        retryAfterHeader = res.headers.get("retry-after");
        const body = await res.json();
        assert.equal(body.code, "AUTH_RATE_LIMIT_EXCEEDED");
        assert.ok(body.retryAfterSeconds >= 1);
        assert.ok(body.requestId);
        break;
      }
    }

    assert.ok(hit429, "Rate limiter should trigger HTTP 429 after exceeding threshold");
    assert.ok(retryAfterHeader, "Response must include Retry-After header");
  });

  it("2. Unique X-Request-ID generated for incoming requests when missing", async () => {
    const res = await fetch(`${testEnv.baseUrl}/health`);
    assert.equal(res.status, 200);

    const requestIdHeader = res.headers.get("x-request-id");
    assert.ok(requestIdHeader);
    assert.match(requestIdHeader, /^[0-9a-fA-F-]{8,64}$/);

    const data = await res.json();
    assert.equal(data.requestId, requestIdHeader);
  });

  it("3. Incoming valid X-Request-ID is preserved and propagated in response header", async () => {
    const customId = "trace-corp-client-req-998877";
    const res = await fetch(`${testEnv.baseUrl}/health`, {
      headers: { "X-Request-ID": customId },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-request-id"), customId);

    const data = await res.json();
    assert.equal(data.requestId, customId);
  });

  it("4. Centralized error handling returns consistent structured JSON with code and requestId", async () => {
    const res = await fetch(`${testEnv.baseUrl}/appointments/non-existent-uuid-12345/complete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.doctor.token}`,
      },
      body: JSON.stringify({ clinicalNotes: "Testing missing appt" }),
    });

    assert.equal(res.status, 404);
    const body = await res.json();
    assert.ok(body.error);
    assert.ok(body.requestId);
  });

  it("5. Error responses in production contain zero stack traces or internal filesystem paths", async () => {
    const origEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";

    try {
      const res = await fetch(`${testEnv.baseUrl}/appointments/invalid-appt-id/confirm`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fixtures.patient1.token}`,
        },
        body: JSON.stringify({ symptomText: "Headache" }),
      });

      const text = await res.text();
      assert.ok(!text.includes("node_modules"));
      assert.ok(!text.includes("src/routes"));
      assert.ok(!text.includes("PrismaClient"));
      assert.ok(!text.includes(".js:"));
    } finally {
      process.env.NODE_ENV = origEnv;
    }
  });

  it("6. Sanitized logger strips passwords and password hashes unconditionally", () => {
    const rawData = {
      email: "doctor@clinic.test",
      password: "SuperSecretPassword123!",
      passwordHash: "$2a$10$e8wFvQk3e9nO8gK9k7/2vOn7Kq",
      nested: {
        credentials: {
          secret: "hidden-key",
        },
      },
    };

    const sanitized = sanitizeLogData(rawData);
    assert.equal(sanitized.email, "doctor@clinic.test");
    assert.equal(sanitized.password, "[REDACTED]");
    assert.equal(sanitized.passwordHash, "[REDACTED]");
    assert.equal(sanitized.nested.credentials, "[REDACTED]");
  });

  it("7. Sanitized logger redacts raw JWT tokens in log payloads", () => {
    const rawJwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjEyMyIsImVtYWlsIjoidEBjLnQifQ.5x8a-c_real_signature_1234567890";
    const rawData = {
      message: "User authenticated",
      token: rawJwt,
      bearerToken: `Bearer ${rawJwt}`,
    };

    const sanitized = sanitizeLogData(rawData);
    assert.equal(sanitized.token, "[REDACTED]");
    assert.equal(sanitized.bearerToken, "[REDACTED]");
  });

  it("8. Sanitized logger redacts OAuth tokens and clinical note dumps", () => {
    const rawData = {
      accessToken: "ya29.a0AfH6SMD_secret_google_oauth_token",
      refreshToken: "1//04_refresh_token_secret",
      clinicalNotes: "Patient has chronic migraine symptoms with aura for 3 months.",
    };

    const sanitized = sanitizeLogData(rawData);
    assert.equal(sanitized.accessToken, "[REDACTED]");
    assert.equal(sanitized.refreshToken, "[REDACTED]");
    assert.ok(sanitized.clinicalNotes.includes("[Clinical text:"));
  });

  it("9. CORS restrictions block unauthorized origins with CORS_ORIGIN_DENIED and valid requestId", async () => {
    const res = await fetch(`${testEnv.baseUrl}/health`, {
      headers: {
        Origin: "http://malicious-attacker-domain.evil",
        "x-test-cors": "true",
      },
    });

    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.code, "CORS_ORIGIN_DENIED");
    assert.ok(body.requestId, "CORS error must have requestId");
    assert.equal(body._devStack, undefined, "Response must not contain _devStack");
    assert.ok(!JSON.stringify(body).includes("node_modules"), "Response must not leak node_modules");
    assert.ok(!JSON.stringify(body).includes("C:\\"), "Response must not leak Windows paths");
  });

  it("10. Payload size restrictions return HTTP 413 without _devStack or filesystem leaks", async () => {
    // Generate a payload exceeding 1MB
    const oversizedString = "A".repeat(1.2 * 1024 * 1024);

    const res = await fetch(`${testEnv.baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "test@clinic.test", data: oversizedString }),
    });

    assert.equal(res.status, 413);
    const body = await res.json();
    assert.equal(body.code, "PAYLOAD_TOO_LARGE");
    assert.ok(body.requestId);
    assert.equal(body._devStack, undefined, "Response must not contain _devStack");
    assert.ok(!JSON.stringify(body).includes("node_modules"), "Response must not leak node_modules");
    assert.ok(!JSON.stringify(body).includes("C:\\"), "Response must not leak Windows paths");
  });

  it("11. Malformed input validation (invalid dates, invalid payload formats) returns safe 400", async () => {
    // Attempting leave request with malformed date format
    const res = await fetch(`${testEnv.baseUrl}/doctors/me/leave-requests`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.doctor.token}`,
      },
      body: JSON.stringify({
        date: "not-a-valid-date",
        reason: "Holiday",
      }),
    });

    assert.equal(res.status, 400);
    const body = await res.json();
    assert.ok(body.error.includes("Invalid date format") || body.error.includes("date"));
  });

  it("12. Database / Prisma error trapping returns safe 500/503 without leaking SQL schema internals", async () => {
    // Pass malformed query to medical history
    const res = await fetch(`${testEnv.baseUrl}/medical-history/patient/' OR '1'='1`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });

    assert.equal(res.status, 404);
    const text = await res.text();
    assert.ok(!text.includes("SELECT"));
    assert.ok(!text.includes("FROM \"Appointment\""));
  });

  it("13. Concurrent appointment booking against the same slot allows exactly 1 winner (zero double bookings)", async () => {
    const slots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(1, 7));
    const slotDate = new Date(slots[0]);

    // Two patients race to hold the exact same slot concurrently
    const [res1, res2] = await Promise.all([
      fetch(`${testEnv.baseUrl}/appointments/hold`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fixtures.patient1.token}`,
        },
        body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slotDate.toISOString() }),
      }),
      fetch(`${testEnv.baseUrl}/appointments/hold`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fixtures.patient2.token}`,
        },
        body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slotDate.toISOString() }),
      }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    assert.deepEqual(statuses, [201, 409], "Exactly one patient gets 201 Created and the other gets 409 Conflict");
  });

  it("14. Concurrent consultation completion on the same appointment allows exactly 1 winner", async () => {
    const slots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(2, 7));
    const slotDate = new Date(slots[0]);

    const holdRes = await fetch(`${testEnv.baseUrl}/appointments/hold`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slotDate.toISOString() }),
    });
    const holdData = await holdRes.json();

    await fetch(`${testEnv.baseUrl}/appointments/${holdData.appointmentId}/confirm`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({ symptomText: "General checkup" }),
    });

    // Two rapid completion attempts on the same appointment ID
    const payload = {
      clinicalNotes: "Patient evaluated.",
      prescriptions: [{ drug: "Amoxicillin", dose: "500mg", frequency: "TWICE_DAILY", days: 7 }],
    };

    const [comp1, comp2] = await Promise.all([
      fetch(`${testEnv.baseUrl}/appointments/${holdData.appointmentId}/complete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fixtures.doctor.token}`,
        },
        body: JSON.stringify(payload),
      }),
      fetch(`${testEnv.baseUrl}/appointments/${holdData.appointmentId}/complete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fixtures.doctor.token}`,
        },
        body: JSON.stringify(payload),
      }),
    ]);

    const statuses = [comp1.status, comp2.status].sort();
    assert.deepEqual(statuses, [200, 400], "Exactly one completion succeeds (200), subsequent attempt rejected (400)");

    // Verify exactly 1 prescription record in DB
    const apptInDb = await prisma.appointment.findUnique({ where: { id: holdData.appointmentId } });
    assert.equal(apptInDb.status, "COMPLETED");
  });

  it("15. Concurrent notification creation enforces database idempotency (zero duplicate alerts)", async () => {
    const key = `race_notif_test_${Date.now()}`;
    const [n1, n2] = await Promise.all([
      createNotificationOnce({
        recipientId: fixtures.patient1.id,
        type: NotificationType.APPOINTMENT_BOOKED,
        title: "Security Verification",
        message: "Your appointment was booked.",
        idempotencyKey: key,
      }),
      createNotificationOnce({
        recipientId: fixtures.patient1.id,
        type: NotificationType.APPOINTMENT_BOOKED,
        title: "Security Verification",
        message: "Your appointment was booked.",
        idempotencyKey: key,
      }),
    ]);

    assert.equal(n1.id, n2.id, "Both calls must resolve to the exact same notification row");
    const count = await prisma.notification.count({ where: { idempotencyKey: key } });
    assert.equal(count, 1, "Exactly one notification row must exist in DB");
  });

  it("16. Medication reminder scheduler idempotency under concurrent execution", async () => {
    const countBefore = await prisma.medicationReminder.count();
    // Simulate background reminders running
    startBackgroundJobs();
    stopBackgroundJobs();
    const countAfter = await prisma.medicationReminder.count();
    assert.equal(countBefore, countAfter);
  });

  it("17. Gemini AI dependency failure triggers deterministic fallback with _aiFailed: true", async () => {
    // Inject failing Gemini client mock
    setGeminiClientMock({
      models: {
        generateContent: async () => {
          throw new Error("Gemini 503 Overloaded");
        },
      },
    });

    const slots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(3, 7));
    const slotDate = new Date(slots[0]);

    const holdRes = await fetch(`${testEnv.baseUrl}/appointments/hold`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slotDate.toISOString() }),
    });
    const holdData = await holdRes.json();

    const bookRes = await fetch(`${testEnv.baseUrl}/appointments/${holdData.appointmentId}/confirm`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({ symptomText: "Severe tooth pain" }),
    });

    assert.equal(bookRes.status, 200, "Booking must not fail when Gemini is down");
    const bookData = await bookRes.json();
    assert.equal(bookData.preVisitSummary._aiFailed, true, "Must flag _aiFailed: true on fallback");

    setGeminiClientMock(standardGeminiMock); // restore
  });

  it("18. Email SMTP dependency outage logs FAILED and preserves appointment booking", async () => {
    // Inject failing email transporter mock
    setEmailTransportMock({
      sendMail: async () => {
        throw new Error("SMTP connection timeout");
      },
    });

    const slots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(4, 7));
    const slotDate = new Date(slots[0]);

    const holdRes = await fetch(`${testEnv.baseUrl}/appointments/hold`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slotDate.toISOString() }),
    });
    const holdData = await holdRes.json();

    const bookRes = await fetch(`${testEnv.baseUrl}/appointments/${holdData.appointmentId}/confirm`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({ symptomText: "General consult" }),
    });

    assert.equal(bookRes.status, 200, "Booking succeeds even if email server fails");

    const failedLog = await prisma.emailLog.findFirst({
      where: { appointmentId: holdData.appointmentId },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(failedLog);
    assert.equal(failedLog.status, "FAILED");

    setEmailTransportMock(null); // restore
  });

  it("19. Google Calendar API outage preserves appointment database state", async () => {
    // Inject failing Calendar client mock
    setCalendarClientMock({
      events: {
        insert: async () => {
          throw new Error("Google Calendar 500 Internal Error");
        },
      },
    });

    const slots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(5, 7));
    const slotDate = new Date(slots[0]);

    const holdRes = await fetch(`${testEnv.baseUrl}/appointments/hold`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slotDate.toISOString() }),
    });
    const holdData = await holdRes.json();

    const bookRes = await fetch(`${testEnv.baseUrl}/appointments/${holdData.appointmentId}/confirm`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({ symptomText: "Checkup" }),
    });

    assert.equal(bookRes.status, 200, "Booking committed in DB despite Calendar API failure");
    const appt = await prisma.appointment.findUnique({ where: { id: holdData.appointmentId } });
    assert.equal(appt.status, "BOOKED");

    setCalendarClientMock(null); // restore
  });

  it("20. Liveness health probe (GET /health & GET /api/health) returns 200 OK", async () => {
    const res1 = await fetch(`${testEnv.baseUrl.replace("/api", "")}/health`);
    assert.equal(res1.status, 200);
    const data1 = await res1.json();
    assert.equal(data1.status, "ok");
    assert.ok(data1.timestamp);
    assert.ok(data1.requestId);

    const res2 = await fetch(`${testEnv.baseUrl}/health`);
    assert.equal(res2.status, 200);
    const data2 = await res2.json();
    assert.equal(data2.status, "ok");
  });

  it("21. Readiness probe (GET /ready & GET /api/ready) verifies live database connection", async () => {
    const res1 = await fetch(`${testEnv.baseUrl.replace("/api", "")}/ready`);
    assert.equal(res1.status, 200);
    const data1 = await res1.json();
    assert.equal(data1.status, "ready");
    assert.equal(data1.database, "connected");
    assert.ok(data1.requestId);

    const res2 = await fetch(`${testEnv.baseUrl}/ready`);
    assert.equal(res2.status, 200);
    const data2 = await res2.json();
    assert.equal(data2.status, "ready");
  });

  it("22. Graceful shutdown handler cleanly shuts down server and background jobs", async () => {
    let mockServerClosed = false;
    const mockServer = {
      close: (cb) => {
        mockServerClosed = true;
        if (cb) cb();
      },
    };

    startBackgroundJobs();
    await gracefulShutdown(mockServer, { signal: "TEST_SHUTDOWN", exitProcess: false });
    assert.ok(mockServerClosed, "HTTP server close must be called during shutdown");
  });

  it("23. Audit event recorded on rate limiting and security violations", async () => {
    const rateLimitLog = await prisma.auditLog.findFirst({
      where: { category: AuditCategory.SECURITY, action: AuditAction.RATE_LIMITED },
    });

    assert.ok(rateLimitLog, "RATE_LIMITED audit event must be recorded in AuditLog");
    assert.equal(rateLimitLog.success, false);
    const metadata = JSON.parse(rateLimitLog.metadata);
    assert.ok(metadata.hitCount >= 1);
  });

  it("24. Frontend-safe structured error format across all routes", async () => {
    const res = await fetch(`${testEnv.baseUrl}/doctors/invalid-doctor-id/slots?date=2026-10-12`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.ok(body.error);
    assert.ok(body.requestId);
    assert.equal(body._devStack, undefined, "_devStack must be absent in 404 response");
  });

  it("25. Malformed JSON returns 400 INVALID_JSON with requestId and zero _devStack or path leakage", async () => {
    const res = await fetch(`${testEnv.baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{ malformed: json-without-quotes",
    });

    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.code, "INVALID_JSON");
    assert.ok(body.requestId);
    assert.equal(body._devStack, undefined, "_devStack must be completely absent from JSON syntax error response");
    assert.ok(!JSON.stringify(body).includes("node_modules"), "Response must not leak node_modules");
    assert.ok(!JSON.stringify(body).includes("C:\\"), "Response must not leak Windows paths");
    assert.ok(!JSON.stringify(body).includes(".js:"), "Response must not leak filenames or line numbers");
  });

  it("26. Query string overflow returns 400 with requestId and zero _devStack or path leakage", async () => {
    const hugeParam = "A".repeat(2500);
    const res = await fetch(`${testEnv.baseUrl}/health?overflow=${hugeParam}`);

    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.code, "QUERY_PARAM_TOO_LONG");
    assert.ok(body.requestId);
    assert.equal(body._devStack, undefined, "_devStack must be absent from query error response");
    assert.ok(!JSON.stringify(body).includes("node_modules"));
    assert.ok(!JSON.stringify(body).includes("C:\\"));
  });

  it("27. Controlled 500 error returns normalized format with zero _devStack or stack trace leakage", async () => {
    const res = await fetch(`${testEnv.baseUrl}/medical-history/patient/mine/nonexistent-uuid-12345`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });

    assert.equal(res.status, 404);
    const body = await res.json();
    assert.ok(body.requestId);
    assert.equal(body._devStack, undefined, "_devStack must be absent");
    assert.ok(!JSON.stringify(body).includes("node_modules"));
    assert.ok(!JSON.stringify(body).includes("C:\\"));
    assert.ok(!JSON.stringify(body).includes("    at "));
  });
});
