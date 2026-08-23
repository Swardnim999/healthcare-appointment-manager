import prisma from "../src/utils/db.js";
import { startTestServer, getTestFixtures, resetDatabase } from "./helpers.js";
import { getDoctorScheduleSlots } from "../src/routes/doctors.js";
import assert from "node:assert/strict";

async function runLiveE2E() {
  console.log("\n=======================================================");
  console.log("🏥 VITALIS HEALTH — PHASE 4 LIVE AUDIT & COMPLIANCE E2E");
  console.log("=======================================================\n");

  await resetDatabase();
  const testEnv = await startTestServer();
  const fixtures = await getTestFixtures();

  try {
    console.log("1. Simulating Doctor 2 attempting unauthorized access to Patient 1 history...");
    const unauthRes = await fetch(`${testEnv.baseUrl}/medical-history/patient/${fixtures.patient1.id}`, {
      headers: { Authorization: `Bearer ${fixtures.doctor2.token}` },
    });
    console.log(`   -> Response status: ${unauthRes.status} (Expected 403)`);
    assert.equal(unauthRes.status, 403);

    console.log("\n2. Simulating Patient booking an appointment...");
    const slots = getDoctorScheduleSlots(fixtures.doctor, "2026-10-12");
    const slotDate = new Date(slots[0]);

    const holdRes = await fetch(`${testEnv.baseUrl}/appointments/hold`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: slotDate.toISOString(),
      }),
    });
    const holdData = await holdRes.json();
    assert.equal(holdRes.status, 201);

    const bookRes = await fetch(`${testEnv.baseUrl}/appointments/${holdData.appointmentId}/confirm`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({
        symptomText: "Routine checkup and persistent migraines",
      }),
    });
    const bookData = await bookRes.json();
    assert.equal(bookRes.status, 200);
    console.log(`   -> Booked appointment ID: ${bookData.id}`);

    console.log("\n3. Simulating Doctor conducting clinical consultation...");
    const compRes = await fetch(`${testEnv.baseUrl}/appointments/${bookData.id}/complete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.doctor.token}`,
      },
      body: JSON.stringify({
        clinicalNotes: "Patient evaluated for migraines. Vital signs stable.",
        prescriptions: [
          {
            drug: "Sumatriptan 50mg",
            dose: "50mg",
            frequency: "ONCE_DAILY",
            days: 10,
          },
          {
            drug: "Magnesium Glycinate 400mg",
            dose: "400mg",
            frequency: "TWICE_DAILY",
            days: 30,
          },
        ],
      }),
    });
    const compData = await compRes.json();
    assert.equal(compRes.status, 200);
    console.log(`   -> Consultation completed. Status: ${compData.status}`);

    console.log("\n4. Simulating Doctor submitting a leave request and Admin approving...");
    const leaveReqRes = await fetch(`${testEnv.baseUrl}/doctors/me/leave-requests`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.doctor.token}`,
      },
      body: JSON.stringify({
        date: "2026-11-16",
        reason: "Attending annual medical conference",
      }),
    });
    const leaveReqData = await leaveReqRes.json();
    assert.equal(leaveReqRes.status, 201);

    const approveRes = await fetch(`${testEnv.baseUrl}/admin/leave-requests/${leaveReqData.id}/approve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fixtures.admin.token}`,
      },
    });
    assert.equal(approveRes.status, 200);
    console.log(`   -> Approved leave request ID: ${leaveReqData.id}`);

    console.log("\n5. Querying Admin Security & Audit Center API...");
    const auditRes = await fetch(`${testEnv.baseUrl}/admin/audit-logs?pageSize=50`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(auditRes.status, 200);
    const auditData = await auditRes.json();
    console.log(`   -> Retrieved ${auditData.logs.length} audit entries (Total in system: ${auditData.pagination.total})`);

    const statsRes = await fetch(`${testEnv.baseUrl}/admin/audit-logs/stats`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(statsRes.status, 200);
    const statsData = await statsRes.json();
    console.log("\n--- AUDIT STATISTICS ---");
    console.log(`   • Total Events: ${statsData.totalEvents}`);
    console.log(`   • Successful Events: ${statsData.successfulEvents}`);
    console.log(`   • Failed / Denied Events: ${statsData.failedEvents}`);
    console.log(`   • Security Alerts: ${statsData.securityEvents}`);
    console.log(`   • Authorization Failures: ${statsData.authorizationFailures}`);
    console.log(`   • Clinical Record Accesses: ${statsData.clinicalRecordAccesses}`);
    console.log(`   • Admin Actions: ${statsData.adminActions}`);

    console.log("\n6. Performing full database secret-scan on auditLog table...");
    const allLogs = await prisma.auditLog.findMany();
    const sensitiveRegex = /(password|passwordhash|\$2[aby]\$\d{2}\$|eyJ[a-zA-Z0-9_-]{10,}\.eyJ[a-zA-Z0-9_-]{10,}|bearer\s+[a-zA-Z0-9._-]+)/i;
    let secretLeaks = 0;

    for (const l of allLogs) {
      if (sensitiveRegex.test(l.metadata)) {
        console.error(`[LEAK DETECTED] in log ${l.id}: ${l.metadata}`);
        secretLeaks++;
      }
    }
    assert.equal(secretLeaks, 0);
    console.log(`   -> Verified ${allLogs.length} audit records: ZERO passwords, JWTs, or secrets detected.`);

    console.log("\n=======================================================");
    console.log("✅ ALL PHASE 4 LIVE E2E AUDIT TESTS PASSED CLEANLY!");
    console.log("=======================================================\n");
  } finally {
    await testEnv.close();
    await prisma.$disconnect();
  }
}

runLiveE2E().catch((err) => {
  console.error("Live E2E Failed:", err);
  process.exit(1);
});
