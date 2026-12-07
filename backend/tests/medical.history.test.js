import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert";
import prisma from "../src/utils/db.js";
import { startTestServer, getTestFixtures, resetDatabase } from "./helpers.js";

describe("Phase 2: Patient Medical History & Clinical Records Tests", () => {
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
  });

  test("1. Patient can retrieve own completed medical history with accurate summary metrics", async () => {
    const d1 = new Date(Date.now() - 172800000); // 2 days ago
    const d2 = new Date(Date.now() - 86400000); // 1 day ago

    // Visit 1 with 2 prescriptions
    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: d1,
        slotEnd: new Date(d1.getTime() + 30 * 60000),
        status: "COMPLETED",
        symptomText: "Severe ear pain and fever",
        preVisitSummary: JSON.stringify({ chiefComplaint: "Acute otitis media" }),
        clinicalNotes: "Tympanic membrane inflamed. Prescribed oral antibiotic and analgesics.",
        prescription: JSON.stringify([
          { drug: "Amoxicillin", dose: "500mg", frequency: "three times daily", days: 7 },
          { drug: "Ibuprofen", dose: "400mg", frequency: "twice daily", days: 3 },
        ]),
        postVisitSummary: JSON.stringify({ summary: "Take full course of antibiotics." }),
      },
    });

    // Visit 2 with 1 prescription
    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: d2,
        slotEnd: new Date(d2.getTime() + 30 * 60000),
        status: "COMPLETED",
        symptomText: "Skin rash on forearm",
        preVisitSummary: JSON.stringify({ chiefComplaint: "Contact dermatitis" }),
        clinicalNotes: "Erythematous rash observed. Advised topical steroid.",
        prescription: JSON.stringify([
          { drug: "Hydrocortisone Cream 1%", dose: "thin layer", frequency: "twice daily", days: 5 },
        ]),
        postVisitSummary: JSON.stringify({ summary: "Apply cream as directed." }),
      },
    });

    // Active BOOKED appointment (must NOT appear in completed history)
    const futureDate = new Date(Date.now() + 86400000);
    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: futureDate,
        slotEnd: new Date(futureDate.getTime() + 30 * 60000),
        status: "BOOKED",
        symptomText: "Routine checkup",
      },
    });

    const res = await fetch(`${serverCtx.baseUrl}/medical-history/patient/mine`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();

    assert.strictEqual(data.summary.totalVisits, 2);
    assert.strictEqual(data.summary.totalPrescriptions, 3); // 2 + 1
    assert.ok(data.summary.mostRecentVisitDate);
    assert.strictEqual(data.records.length, 2);

    // Verify chronological order: newest first (d2 then d1)
    assert.strictEqual(data.records[0].preVisitSummary.chiefComplaint, "Contact dermatitis");
    assert.strictEqual(data.records[1].preVisitSummary.chiefComplaint, "Acute otitis media");
  });

  test("2. Patient can retrieve single completed visit detail via GET /patient/mine/:id", async () => {
    const d1 = new Date(Date.now() - 86400000);
    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: d1,
        slotEnd: new Date(d1.getTime() + 30 * 60000),
        status: "COMPLETED",
        symptomText: "Cough and mild chest discomfort",
        preVisitSummary: JSON.stringify({
          chiefComplaint: "Acute bronchitis",
          suggestedQuestions: ["How long have you had this cough?"],
        }),
        clinicalNotes: "Clear lungs, viral etiology likely.",
        prescription: JSON.stringify([
          { drug: "Guaifenesin", dose: "400mg", frequency: "twice daily", days: 5 },
        ]),
        postVisitSummary: JSON.stringify({ summary: "Stay hydrated and rest." }),
      },
    });

    const res = await fetch(`${serverCtx.baseUrl}/medical-history/patient/mine/${appt.id}`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.id, appt.id);
    assert.strictEqual(data.doctor.name, fixtures.doctor.user.name);
    assert.strictEqual(data.prescription.length, 1);
    assert.strictEqual(data.prescription[0].drug, "Guaifenesin");
    assert.strictEqual(data.clinicalNotes, "Clear lungs, viral etiology likely.");
    assert.strictEqual(data.postVisitSummary.summary, "Stay hydrated and rest.");
  });

  test("3. Patient CANNOT access another patient's medical history (404/403)", async () => {
    const d1 = new Date(Date.now() - 86400000);
    // Appointment belongs to patient 2
    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient2.id,
        slotStart: d1,
        slotEnd: new Date(d1.getTime() + 30 * 60000),
        status: "COMPLETED",
        clinicalNotes: "Confidential notes of patient 2",
      },
    });

    // Patient 1 tries to access patient 2's specific record
    const res = await fetch(`${serverCtx.baseUrl}/medical-history/patient/mine/${appt.id}`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.strictEqual(res.status, 404);

    // Patient 1 tries to call /patient/:patientId
    const res2 = await fetch(`${serverCtx.baseUrl}/medical-history/patient/${fixtures.patient2.id}`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.strictEqual(res2.status, 403);
  });

  test("4. Unauthenticated requests to medical history endpoints return 401 Unauthorized", async () => {
    const res1 = await fetch(`${serverCtx.baseUrl}/medical-history/patient/mine`);
    assert.strictEqual(res1.status, 401);

    const res2 = await fetch(`${serverCtx.baseUrl}/medical-history/patient/${fixtures.patient1.id}`);
    assert.strictEqual(res2.status, 401);
  });

  test("5. Doctor can retrieve medical history for an AUTHORIZED patient (has past/current appointment)", async () => {
    const pastDate = new Date(Date.now() - 86400000);

    // Appointment with Doctor 1 (Dr. Rao)
    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: pastDate,
        slotEnd: new Date(pastDate.getTime() + 30 * 60000),
        status: "COMPLETED",
        clinicalNotes: "Past completed consultation with Dr. Rao",
        prescription: JSON.stringify([
          { drug: "Paracetamol", dose: "650mg", frequency: "once daily", days: 3 },
        ]),
      },
    });

    // Dr. Rao calls /patient/:patientId
    const res = await fetch(`${serverCtx.baseUrl}/medical-history/patient/${fixtures.patient1.id}`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.summary.totalVisits, 1);
    assert.strictEqual(data.records.length, 1);
    assert.strictEqual(data.records[0].clinicalNotes, "Past completed consultation with Dr. Rao");
  });

  test("6. Doctor CANNOT retrieve medical history for an UNAUTHORIZED patient (no appointment relation) (403 Forbidden)", async () => {
    const pastDate = new Date(Date.now() - 86400000);

    // Patient 1 only has appointments with Doctor 1 (Dr. Rao)
    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: pastDate,
        slotEnd: new Date(pastDate.getTime() + 30 * 60000),
        status: "COMPLETED",
        clinicalNotes: "Private notes with Dr. Rao",
      },
    });

    // Doctor 2 (Dr. Second) tries to query Patient 1's history
    const res = await fetch(`${serverCtx.baseUrl}/medical-history/patient/${fixtures.patient1.id}`, {
      headers: { Authorization: `Bearer ${fixtures.doctor2.token}` },
    });

    assert.strictEqual(res.status, 403);
    const data = await res.json();
    assert.match(data.error, /not authorized/i);
  });

  test("7. Admin can retrieve any patient's medical history", async () => {
    const pastDate = new Date(Date.now() - 86400000);

    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: pastDate,
        slotEnd: new Date(pastDate.getTime() + 30 * 60000),
        status: "COMPLETED",
        clinicalNotes: "Clinical record under admin oversight",
      },
    });

    const res = await fetch(`${serverCtx.baseUrl}/medical-history/patient/${fixtures.patient1.id}`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });

    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.summary.totalVisits, 1);
  });

  test("8. Medical history response DTOs never expose passwordHash, JWTs, or sensitive user fields", async () => {
    const pastDate = new Date(Date.now() - 86400000);

    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: pastDate,
        slotEnd: new Date(pastDate.getTime() + 30 * 60000),
        status: "COMPLETED",
        clinicalNotes: "Privacy audit consultation",
      },
    });

    const res = await fetch(`${serverCtx.baseUrl}/medical-history/patient/mine`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });

    const bodyText = await res.text();
    assert.strictEqual(bodyText.includes("passwordHash"), false);
    assert.strictEqual(bodyText.includes("dummy"), false);
    assert.strictEqual(bodyText.includes("accessToken"), false);
    assert.strictEqual(bodyText.includes("refreshToken"), false);
  });

  test("9. Medical history supports searching by doctor name, symptom, or medication", async () => {
    const d1 = new Date(Date.now() - 172800000);
    const d2 = new Date(Date.now() - 86400000);

    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: d1,
        slotEnd: new Date(d1.getTime() + 30 * 60000),
        status: "COMPLETED",
        symptomText: "Allergic rhinitis and nasal blockage",
        prescription: JSON.stringify([
          { drug: "Cetirizine", dose: "10mg", frequency: "once daily", days: 10 },
        ]),
      },
    });

    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: d2,
        slotEnd: new Date(d2.getTime() + 30 * 60000),
        status: "COMPLETED",
        symptomText: "Sprained ankle swelling",
        prescription: JSON.stringify([
          { drug: "Aceclofenac", dose: "100mg", frequency: "twice daily", days: 5 },
        ]),
      },
    });

    // Search by medication name "Cetirizine"
    const resMed = await fetch(`${serverCtx.baseUrl}/medical-history/patient/mine?search=Cetirizine`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    const dataMed = await resMed.json();
    assert.strictEqual(dataMed.records.length, 1);
    assert.strictEqual(dataMed.records[0].prescription[0].drug, "Cetirizine");

    // Search by symptom "Sprained ankle"
    const resSymp = await fetch(`${serverCtx.baseUrl}/medical-history/patient/mine?search=ankle`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    const dataSymp = await resSymp.json();
    assert.strictEqual(dataSymp.records.length, 1);
    assert.strictEqual(dataSymp.records[0].prescription[0].drug, "Aceclofenac");
  });

  test("10. Multi-medication prescriptions remain consistent and intact without duplicate entries", async () => {
    const d1 = new Date(Date.now() - 86400000);
    const complexRx = [
      { drug: "Amoxicillin-Clavulanate", dose: "625mg", frequency: "twice daily", days: 7 },
      { drug: "Probiotic Capsule", dose: "1 cap", frequency: "once daily", days: 10 },
      { drug: "Paracetamol", dose: "500mg", frequency: "as needed", days: 3 },
    ];

    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: d1,
        slotEnd: new Date(d1.getTime() + 30 * 60000),
        status: "COMPLETED",
        prescription: JSON.stringify(complexRx),
      },
    });

    const res = await fetch(`${serverCtx.baseUrl}/medical-history/patient/mine`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });

    const data = await res.json();
    assert.strictEqual(data.summary.totalPrescriptions, 3);
    assert.strictEqual(data.records[0].prescription.length, 3);
    assert.strictEqual(data.records[0].prescription[0].drug, "Amoxicillin-Clavulanate");
    assert.strictEqual(data.records[0].prescription[1].drug, "Probiotic Capsule");
    assert.strictEqual(data.records[0].prescription[2].drug, "Paracetamol");
  });

  test("11. Doctor with only HELD or CANCELLED appointment CANNOT access patient medical history (403 Forbidden)", async () => {
    const pastDate = new Date(Date.now() - 86400000);
    const futureDate = new Date(Date.now() + 86400000);

    // Completed history belongs to Doctor 1
    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: pastDate,
        slotEnd: new Date(pastDate.getTime() + 30 * 60000),
        status: "COMPLETED",
        clinicalNotes: "Confidential record with Dr. Rao",
      },
    });

    // Doctor 2 has a temporary HELD slot and a CANCELLED slot with Patient 1
    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor2.id,
        patientId: fixtures.patient1.id,
        slotStart: futureDate,
        slotEnd: new Date(futureDate.getTime() + 30 * 60000),
        status: "HELD",
        holdExpiresAt: new Date(Date.now() + 300000),
      },
    });

    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor2.id,
        patientId: fixtures.patient1.id,
        slotStart: new Date(futureDate.getTime() + 3600000),
        slotEnd: new Date(futureDate.getTime() + 5400000),
        status: "CANCELLED",
      },
    });

    const res = await fetch(`${serverCtx.baseUrl}/medical-history/patient/${fixtures.patient1.id}`, {
      headers: { Authorization: `Bearer ${fixtures.doctor2.token}` },
    });
    assert.strictEqual(res.status, 403);
  });

  test("12. Doctor with active BOOKED appointment CAN access patient medical history (200 OK)", async () => {
    const pastDate = new Date(Date.now() - 86400000);
    const futureDate = new Date(Date.now() + 86400000);

    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: pastDate,
        slotEnd: new Date(pastDate.getTime() + 30 * 60000),
        status: "COMPLETED",
        clinicalNotes: "Prior visit notes",
      },
    });

    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor2.id,
        patientId: fixtures.patient1.id,
        slotStart: futureDate,
        slotEnd: new Date(futureDate.getTime() + 30 * 60000),
        status: "BOOKED",
      },
    });

    const res = await fetch(`${serverCtx.baseUrl}/medical-history/patient/${fixtures.patient1.id}`, {
      headers: { Authorization: `Bearer ${fixtures.doctor2.token}` },
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.summary.totalVisits, 1);
  });
});
