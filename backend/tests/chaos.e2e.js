import "dotenv/config";
import assert from "node:assert/strict";
import prisma from "../src/utils/db.js";
import { startTestServer, getTestFixtures, resetDatabase, standardGeminiMock } from "./helpers.js";
import { setGeminiClientMock } from "../src/services/llm.js";
import { setEmailTransportMock } from "../src/services/email.js";
import { setCalendarClientMock } from "../src/services/calendar.js";
import { defaultStore } from "../src/middleware/rateLimiter.js";
import { AuditCategory, AuditAction } from "../src/services/audit.js";

async function runChaosE2E() {
  console.log("===============================================================");
  console.log("   VITALIS HEALTH: PHASE 5 LIVE RELIABILITY & HARDENING E2E");
  console.log("===============================================================\n");

  await resetDatabase();
  const testEnv = await startTestServer();
  const fixtures = await getTestFixtures();

  try {
    // 1. Health & Readiness Probe Live Verification
    console.log("[1/6] Probing Health & Readiness Endpoints...");
    const healthRes = await fetch(`${testEnv.baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthData = await healthRes.json();
    assert.equal(healthData.status, "ok");
    assert.ok(healthData.requestId);
    console.log(`  ✓ Liveness probe OK: status=${healthData.status}, requestId=${healthData.requestId}`);

    const readyRes = await fetch(`${testEnv.baseUrl}/ready`);
    assert.equal(readyRes.status, 200);
    const readyData = await readyRes.json();
    assert.equal(readyData.status, "ready");
    assert.equal(readyData.database, "connected");
    console.log(`  ✓ Readiness probe OK: database=${readyData.database}, timestamp=${readyData.timestamp}`);

    // 2. Scoped Rate Limiter Live Trigger
    console.log("\n[2/6] Triggering Scoped Rate Limiter (Auth Endpoint)...");
    defaultStore.reset();
    let hit429 = false;
    for (let i = 0; i < 17; i++) {
      const res = await fetch(`${testEnv.baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-test-rate-limit": "true" },
        body: JSON.stringify({ email: "rate-limit-test@clinic.test", password: "wrong" }),
      });
      if (res.status === 429) {
        hit429 = true;
        const body = await res.json();
        const retryAfter = res.headers.get("retry-after");
        console.log(`  ✓ HTTP 429 triggered! code=${body.code}, Retry-After=${retryAfter}s, requestId=${body.requestId}`);
        break;
      }
    }
    assert.ok(hit429, "Rate limiter did not trigger 429");

    // 3. Secret Leakage Verification on Error Responses
    console.log("\n[3/6] Testing Safe Error Response & Zero Stack Trace Leaks...");
    const errorRes = await fetch(`${testEnv.baseUrl}/appointments/malformed-id-9999/complete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.doctor.token}`,
      },
      body: JSON.stringify({ clinicalNotes: "Attempting bad request" }),
    });
    const errorBody = await errorRes.json();
    assert.equal(errorRes.status, 404);
    assert.ok(errorBody.requestId);
    assert.ok(!JSON.stringify(errorBody).includes("passwordHash"));
    assert.ok(!JSON.stringify(errorBody).includes("node_modules"));
    console.log(`  ✓ Safe error response: status=${errorRes.status}, error="${errorBody.error}", requestId=${errorBody.requestId}`);

    // 4. Concurrency Hardening: Race Condition on Same Appointment Hold Slot
    console.log("\n[4/6] Concurrency Stress Test: 2 Patients Racing for Exact Same Hold Slot...");
    const slotStart = new Date("2026-12-15T09:00:00.000Z").toISOString();
    const [race1, race2] = await Promise.all([
      fetch(`${testEnv.baseUrl}/appointments/hold`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
        body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart }),
      }),
      fetch(`${testEnv.baseUrl}/appointments/hold`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
        body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart }),
      }),
    ]);
    const results = [race1.status, race2.status].sort();
    assert.deepEqual(results, [201, 409]);
    console.log(`  ✓ Concurrency resolved safely: exactly 1 winner (201) and 1 loser (409 Conflict). Zero double-bookings!`);

    // 5. External Dependency Failure Simulation (Gemini LLM Outage)
    console.log("\n[5/6] Dependency Outage Simulation: Gemini API Down (503 Service Unavailable)...");
    setGeminiClientMock({
      models: {
        generateContent: async () => {
          throw new Error("Simulated Gemini Outage 503");
        },
      },
    });

    const holdRes = await fetch(`${testEnv.baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: new Date("2026-12-16T10:00:00.000Z").toISOString() }),
    });
    const holdData = await holdRes.json();

    const bookRes = await fetch(`${testEnv.baseUrl}/appointments/${holdData.appointmentId}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ symptomText: "High fever and fatigue" }),
    });

    assert.equal(bookRes.status, 200);
    const bookData = await bookRes.json();
    assert.equal(bookData.preVisitSummary._aiFailed, true);
    console.log(`  ✓ Graceful degradation: appointment BOOKED successfully, _aiFailed=${bookData.preVisitSummary._aiFailed}, urgency="${bookData.preVisitSummary.urgency}"`);

    // 6. Audit Trail Integration for Reliability Events
    console.log("\n[6/6] Verifying Immutable Audit Trail for Security & Reliability Events...");
    const rateLimitAudit = await prisma.auditLog.findFirst({
      where: { action: AuditAction.RATE_LIMITED, category: AuditCategory.SECURITY },
    });
    assert.ok(rateLimitAudit);
    console.log(`  ✓ RATE_LIMITED event recorded in immutable audit log: action=${rateLimitAudit.action}, actorRole=${rateLimitAudit.actorRole}`);

    console.log("\n===============================================================");
    console.log("  >>> ALL PHASE 5 CHAOS & RELIABILITY CHECKS PASSED (6/6) <<<");
    console.log("===============================================================\n");
  } finally {
    setGeminiClientMock(standardGeminiMock);
    setEmailTransportMock({ sendMail: async () => ({ messageId: 'test-mock-mail-id' }) });
    setCalendarClientMock(null);
    if (testEnv) await testEnv.close();
    await prisma.$disconnect();
  }
}

runChaosE2E().catch((err) => {
  console.error("Chaos test failed:", err);
  process.exit(1);
});
