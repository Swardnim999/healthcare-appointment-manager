import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert";
import prisma from "../src/utils/db.js";
import { startTestServer, getTestFixtures, resetDatabase, standardGeminiMock } from "./helpers.js";
import { setEmailTransportMock } from "../src/services/email.js";
import { setGeminiClientMock } from "../src/services/llm.js";

describe("Phase 1: Doctor Consultation Workspace & Security Tests", () => {
  let serverCtx;
  let fixtures;

  before(async () => {
    serverCtx = await startTestServer();
  });

  after(async () => {
    if (serverCtx?.close) await serverCtx.close();
  });

  beforeEach(async () => {
    await resetDatabase();
    fixtures = await getTestFixtures();
    setGeminiClientMock(standardGeminiMock);
    setEmailTransportMock({ sendMail: async () => ({ messageId: "test-mail-id" }) });
  });

  test("1. Doctor can fetch own BOOKED appointment details via GET /api/appointments/:id", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "BOOKED",
        symptomText: "Persistent fever and headache for 3 days",
        preVisitSummary: JSON.stringify({
          urgency: "MEDIUM",
          chiefComplaint: "Persistent fever",
          suggestedQuestions: ["When did fever start?"],
        }),
        urgency: "MEDIUM",
      },
    });

    const res = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.id, appt.id);
    assert.strictEqual(data.patient?.id, fixtures.patient1.id);
    assert.strictEqual(data.doctor?.id, fixtures.doctor.id);
    assert.strictEqual(data.status, "BOOKED");
    assert.strictEqual(data.urgency, "MEDIUM");
    assert.strictEqual(data.preVisitSummary.chiefComplaint, "Persistent fever");
  });

  test("2. Doctor CANNOT access another doctor's appointment via GET /api/appointments/:id (403 Forbidden)", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    // Appointment assigned to doctor 1 (Dr. Rao)
    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "BOOKED",
      },
    });

    // Attempted access by doctor 2 (Dr. Second)
    const res = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}`, {
      headers: { Authorization: `Bearer ${fixtures.doctor2.token}` },
    });

    assert.strictEqual(res.status, 403);
    const data = await res.json();
    assert.match(data.error, /not authorized/i);
  });

  test("3. Patient cannot access doctor consultation draft or complete endpoints (403 Forbidden)", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "BOOKED",
      },
    });

    // Patient calls draft endpoint
    const draftRes = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/draft`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${fixtures.patient1.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clinicalNotes: "Hacked notes" }),
    });
    assert.strictEqual(draftRes.status, 403);

    // Patient calls complete endpoint
    const completeRes = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.patient1.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clinicalNotes: "Hacked notes", prescription: [] }),
    });
    assert.strictEqual(completeRes.status, 403);
  });

  test("4. Doctor can save draft notes and prescriptions without completing (status remains BOOKED)", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "BOOKED",
      },
    });

    const draftPayload = {
      clinicalNotes: "Patient presents with mild pharyngitis. Temp 99.2F. Vital signs normal.",
      prescription: [
        { drug: "Amoxicillin", dose: "500mg", frequency: "three times daily", days: 7 },
      ],
    };

    const res = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/draft`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(draftPayload),
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.appointment.status, "BOOKED");
    assert.strictEqual(data.appointment.clinicalNotes, draftPayload.clinicalNotes);
    assert.strictEqual(data.appointment.prescription.length, 1);
    assert.strictEqual(data.appointment.prescription[0].drug, "Amoxicillin");

    // Verify in DB that status is still BOOKED and no reminders/email were sent
    const dbAppt = await prisma.appointment.findUnique({ where: { id: appt.id } });
    assert.strictEqual(dbAppt.status, "BOOKED");
    assert.strictEqual(dbAppt.clinicalNotes, draftPayload.clinicalNotes);

    const reminders = await prisma.medicationReminder.findMany({ where: { appointmentId: appt.id } });
    assert.strictEqual(reminders.length, 0);
  });

  test("5. Doctor CANNOT save draft or complete another doctor's appointment (403 Forbidden)", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id, // Dr. Rao
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "BOOKED",
      },
    });

    // Dr. Second tries to draft
    const draftRes = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/draft`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${fixtures.doctor2.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clinicalNotes: "Unauthorized draft" }),
    });
    assert.strictEqual(draftRes.status, 403);

    // Dr. Second tries to complete
    const completeRes = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor2.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clinicalNotes: "Unauthorized complete", prescription: [] }),
    });
    assert.strictEqual(completeRes.status, 403);
  });

  test("6. Attempting to draft or complete a COMPLETED appointment is rejected (400 Bad Request)", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "COMPLETED",
        clinicalNotes: "Initial complete notes",
      },
    });

    const draftRes = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/draft`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clinicalNotes: "New notes" }),
    });
    assert.strictEqual(draftRes.status, 400);

    const completeRes = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clinicalNotes: "Re-complete notes", prescription: [] }),
    });
    assert.strictEqual(completeRes.status, 400);
  });

  test("7. Attempting to draft or complete a CANCELLED appointment is rejected (400 Bad Request)", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "CANCELLED",
      },
    });

    const draftRes = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/draft`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clinicalNotes: "Draft for cancelled appt" }),
    });
    assert.strictEqual(draftRes.status, 400);

    const completeRes = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clinicalNotes: "Complete cancelled appt", prescription: [] }),
    });
    assert.strictEqual(completeRes.status, 400);
  });

  test("8. Full Complete Consultation workflow: BOOKED -> COMPLETED with authoritative prescription and reminders", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "BOOKED",
        symptomText: "Cough and congestion",
      },
    });

    const completePayload = {
      clinicalNotes: "Acute viral bronchitis. Rest and hydration advised.",
      prescription: [
        { drug: "Guaifenesin", dose: "400mg", frequency: "twice daily", days: 5 },
        { drug: "Acetaminophen", dose: "500mg", frequency: "once daily", days: 3 },
      ],
    };

    const res = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(completePayload),
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.status, "COMPLETED");
    assert.strictEqual(data.clinicalNotes, completePayload.clinicalNotes);
    assert.strictEqual(data.prescription.length, 2);
    assert.ok(data.postVisitSummary);
    assert.ok(data.reminderCount > 0);

    // Verify DB integrity
    const dbAppt = await prisma.appointment.findUnique({ where: { id: appt.id } });
    assert.strictEqual(dbAppt.status, "COMPLETED");
    const parsedDbRx = JSON.parse(dbAppt.prescription);
    assert.strictEqual(parsedDbRx.length, 2);
    assert.strictEqual(parsedDbRx[0].drug, "Guaifenesin");
    assert.strictEqual(parsedDbRx[1].drug, "Acetaminophen");

    // Reminders scheduled in DB
    const reminders = await prisma.medicationReminder.findMany({ where: { appointmentId: appt.id } });
    assert.strictEqual(reminders.length, data.reminderCount);

    // EmailLog created with CONSULTATION_COMPLETED type and formatted subject
    const emails = await prisma.emailLog.findMany({ where: { appointmentId: appt.id } });
    assert.strictEqual(emails.length, 1);
    assert.strictEqual(emails[0].type, "CONSULTATION_COMPLETED");
    assert.strictEqual(emails[0].toEmail, fixtures.patient1.email);
    assert.strictEqual(emails[0].subject, "Vitalis Health — Consultation Summary & Care Plan");
    assert.ok(emails[0].body.includes("Guaifenesin"));
    assert.ok(emails[0].body.includes("Acetaminophen"));
  });

  test("9. Re-completing an already completed appointment is rejected (400 Bad Request)", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "BOOKED",
      },
    });

    // 1st complete -> succeeds
    const res1 = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clinicalNotes: "First completion", prescription: [] }),
    });
    assert.strictEqual(res1.status, 200);

    // 2nd complete -> rejected
    const res2 = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ clinicalNotes: "Second completion attempt", prescription: [] }),
    });
    assert.strictEqual(res2.status, 400);
  });

  test("10. Patient medical history returns authoritative prescriptions, doctor details, and post-visit summaries", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "BOOKED",
      },
    });

    await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        clinicalNotes: "Patient evaluated for routine hypertension follow-up.",
        prescription: [
          { drug: "Lisinopril", dose: "10mg", frequency: "once daily", days: 30 },
        ],
      }),
    });

    // Patient requests their medical history
    const historyRes = await fetch(`${serverCtx.baseUrl}/medical-history/patient/mine`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.strictEqual(historyRes.status, 200);
    const historyData = await historyRes.json();
    assert.ok(Array.isArray(historyData.records));
    const completedVisit = historyData.records.find((h) => h.id === appt.id);
    assert.ok(completedVisit);
    assert.strictEqual(completedVisit.status, "COMPLETED");
    assert.strictEqual(completedVisit.clinicalNotes, "Patient evaluated for routine hypertension follow-up.");
    assert.strictEqual(completedVisit.prescription.length, 1);
    assert.strictEqual(completedVisit.prescription[0].drug, "Lisinopril");
  });

  test("11. Validates individual prescription fields and rejects malformed items", async () => {
    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "BOOKED",
      },
    });

    // Missing drug name
    const resNoDrug = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        clinicalNotes: "Exam notes",
        prescription: [{ drug: "", dose: "500mg", frequency: "once daily", days: 5 }],
      }),
    });
    assert.strictEqual(resNoDrug.status, 400);

    // Missing dose
    const resNoDose = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        clinicalNotes: "Exam notes",
        prescription: [{ drug: "Amoxicillin", dose: "", frequency: "once daily", days: 5 }],
      }),
    });
    assert.strictEqual(resNoDose.status, 400);

    // Invalid days (0 or negative)
    const resInvalidDays = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        clinicalNotes: "Exam notes",
        prescription: [{ drug: "Amoxicillin", dose: "500mg", frequency: "once daily", days: 0 }],
      }),
    });
    assert.strictEqual(resInvalidDays.status, 400);
  });

  test("12. Consultation completion email failure is non-blocking and records FAILED status", async () => {
    // Force email failure
    setEmailTransportMock({
      sendMail: async () => {
        throw new Error("SMTP connection timeout 504");
      },
    });

    const start = new Date(Date.now() + 86400000);
    const end = new Date(start.getTime() + 30 * 60000);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start,
        slotEnd: end,
        status: "BOOKED",
      },
    });

    const completeRes = await fetch(`${serverCtx.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        clinicalNotes: "Follow-up notes with email failure simulation.",
        prescription: [{ drug: "Ibuprofen", dose: "400mg", frequency: "twice daily", days: 3 }],
      }),
    });

    // Must succeed despite email outage
    assert.strictEqual(completeRes.status, 200);
    const data = await completeRes.json();
    assert.strictEqual(data.status, "COMPLETED");

    // DB appointment must be COMPLETED
    const dbAppt = await prisma.appointment.findUnique({ where: { id: appt.id } });
    assert.strictEqual(dbAppt.status, "COMPLETED");

    // EmailLog must record FAILED status and error
    const emails = await prisma.emailLog.findMany({ where: { appointmentId: appt.id } });
    assert.strictEqual(emails.length, 1);
    assert.strictEqual(emails[0].type, "CONSULTATION_COMPLETED");
    assert.strictEqual(emails[0].status, "FAILED");
    assert.strictEqual(emails[0].lastError, "SMTP connection timeout 504");

    // Restore working mock
    setEmailTransportMock({ sendMail: async () => ({ messageId: "test-mail-id" }) });
  });
});
