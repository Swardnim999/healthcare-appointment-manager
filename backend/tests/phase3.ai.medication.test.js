import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import prisma from "../src/utils/db.js";
import {
  startTestServer,
  getTestFixtures,
  resetDatabase,
  getFutureClinicDateStr,
  standardGeminiMock,
} from "./helpers.js";
import { getDoctorScheduleSlots } from "../src/routes/doctors.js";
import { setGeminiClientMock } from "../src/services/llm.js";
import { setEmailTransportMock, retryFailedEmails } from "../src/services/email.js";
import { sendDueMedicationReminders, sendDueAppointmentReminders } from "../src/jobs/reminders.js";
import {
  classifyMedicationRegimen,
  shouldDispatchMedicationReminder,
} from "../src/utils/medications.js";
import {
  getClinicDateStr,
  clinicLocalToUtcDate,
} from "../src/utils/timezone.js";
import {
  getAiUrgencyInfo,
  extractClassifiedMedications,
} from "../../frontend/src/utils/clinicalHelpers.js";

describe("Phase 3: AI Urgency, Medication Lifecycle & Reminder Regression Tests", () => {
  let serverInstance;
  let baseUrl;
  let fixtures;

  before(async () => {
    serverInstance = await startTestServer();
    baseUrl = serverInstance.baseUrl;
    fixtures = await getTestFixtures();
  });

  after(async () => {
    setGeminiClientMock(standardGeminiMock);
    setEmailTransportMock(null);
    if (serverInstance) await serverInstance.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase();
    setGeminiClientMock(standardGeminiMock);
    setEmailTransportMock({ sendMail: async () => ({ messageId: "test-mail-id" }) });
  });

  it("1. Booking succeeds when Gemini fails, stores null urgency, and emails/notifications/audit stay honest", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const slot = getDoctorScheduleSlots(fixtures.doctor, futureMonday)[0];

    setGeminiClientMock({
      models: {
        generateContent: async () => {
          const err = new Error("Gemini service unavailable 503");
          err.status = 503;
          throw err;
        },
      },
    });

    const holdRes = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slot.toISOString() }),
    });
    assert.equal(holdRes.status, 201);
    const { appointmentId } = await holdRes.json();

    const confirmRes = await fetch(`${baseUrl}/appointments/${appointmentId}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ symptomText: "Persistent headache and fatigue" }),
    });
    assert.equal(confirmRes.status, 200);
    const confirmBody = await confirmRes.json();

    assert.equal(confirmBody.status, "BOOKED");
    assert.equal(confirmBody.urgency, null);
    assert.equal(confirmBody.preVisitSummary._aiFailed, true);
    assert.equal(confirmBody.preVisitSummary.urgency, null);

    const dbAppt = await prisma.appointment.findUnique({ where: { id: appointmentId } });
    assert.equal(dbAppt.urgency, null);
    assert.equal(dbAppt.symptomText, "Persistent headache and fatigue");

    // Doctor booking email & notification must NOT claim an AI urgency occurred
    const doctorEmail = await prisma.emailLog.findFirst({
      where: { appointmentId, toEmail: fixtures.doctor.user.email, type: "BOOKING_CONFIRMATION" },
    });
    assert.ok(doctorEmail);
    assert.ok(doctorEmail.body.includes("AI assessment unavailable"));
    assert.equal(doctorEmail.body.includes("AI-Assessed Urgency"), false);

    const doctorNotif = await prisma.notification.findFirst({
      where: { relatedEntityId: appointmentId, recipientId: fixtures.doctor.userId },
    });
    assert.ok(doctorNotif);
    assert.ok(doctorNotif.message.includes("AI assessment unavailable"));

    const audit = await prisma.auditLog.findFirst({
      where: { resourceId: appointmentId, action: "APPOINTMENT_BOOKED" },
    });
    assert.ok(audit);
    const auditMeta = JSON.parse(audit.metadata);
    assert.equal(auditMeta.urgency, null);
    assert.equal(auditMeta.aiAssessmentFailed, true);
  });

  it("2. Historical rows with urgency=MEDIUM and _aiFailed=true serialize as unassessed and are excluded from urgent metrics while staying visible", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const slots = getDoctorScheduleSlots(fixtures.doctor, futureMonday);

    const historicalFallbackAppt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slots[0],
        slotEnd: new Date(slots[0].getTime() + 30 * 60000),
        status: "BOOKED",
        urgency: "MEDIUM",
        symptomText: "Sore throat",
        preVisitSummary: JSON.stringify({
          urgency: "MEDIUM",
          chiefComplaint: "Sore throat",
          suggestedQuestions: ["Q1"],
          _aiFailed: true,
        }),
      },
    });

    const assessedHighAppt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient2.id,
        slotStart: slots[1],
        slotEnd: new Date(slots[1].getTime() + 30 * 60000),
        status: "BOOKED",
        urgency: "HIGH",
        symptomText: "Chest tightness",
        preVisitSummary: JSON.stringify({
          urgency: "HIGH",
          chiefComplaint: "Chest tightness",
          suggestedQuestions: ["Q1"],
          _aiFailed: false,
        }),
      },
    });

    // Doctor queue exposes both visits (none hidden), but fallback row urgency is null
    const docMineRes = await fetch(`${baseUrl}/appointments/doctor/mine`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });
    assert.equal(docMineRes.status, 200);
    const docAppts = await docMineRes.json();
    assert.equal(docAppts.length, 2);

    const fallbackDto = docAppts.find((a) => a.id === historicalFallbackAppt.id);
    const highDto = docAppts.find((a) => a.id === assessedHighAppt.id);
    assert.equal(fallbackDto.urgency, null);
    assert.equal(highDto.urgency, "HIGH");

    // Admin directory and Medical History also treat legacy _aiFailed=true rows honestly
    const adminRes = await fetch(`${baseUrl}/admin/appointments`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(adminRes.status, 200);
    const adminAppts = await adminRes.json();
    assert.equal(adminAppts.find((a) => a.id === historicalFallbackAppt.id).urgency, null);

    // Completed historical fallback medical history must not fabricate urgency ("LOW" or "MEDIUM")
    await prisma.appointment.update({
      where: { id: historicalFallbackAppt.id },
      data: { status: "COMPLETED" },
    });
    const histRes = await fetch(`${baseUrl}/medical-history/patient/mine`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(histRes.status, 200);
    const histBody = await histRes.json();
    assert.equal(histBody.records[0].urgency, null);

    // Frontend shared helper treats historical raw MEDIUM+_aiFailed=true row as unassessed
    const legacyRawRow = {
      urgency: "MEDIUM",
      preVisitSummary: { urgency: "MEDIUM", _aiFailed: true },
    };
    const infoLegacy = getAiUrgencyInfo(legacyRawRow);
    assert.equal(infoLegacy.isAssessed, false);
    assert.equal(infoLegacy.urgency, null);

    // Urgency stats exclude unassessed appointments
    const assessedUrgentCount = [legacyRawRow, highDto].filter((a) => {
      const info = getAiUrgencyInfo(a);
      return info.isAssessed && (info.urgency === "HIGH" || info.urgency === "MEDIUM");
    }).length;
    assert.equal(assessedUrgentCount, 1);
  });

  it("3. Classifies medication lifecycle across first day, final day, clinic midnight expiry, 1-day, Aug-2026 historical, and invalid durations", () => {
    // 5-day prescription starting Dec 4, 2026 in IST -> active Dec 4..Dec 8, expired Dec 9 00:00 IST (Dec 8 18:30Z)
    const fiveDayAppt = {
      status: "COMPLETED",
      slotStart: "2026-12-01T04:00:00.000Z", // Scheduled slot earlier; actual prescribedAt Dec 4
      updatedAt: "2026-12-04T06:00:00.000Z",
      prescription: [
        { drug: "Amoxicillin", dose: "500mg", frequency: "twice daily", days: 5, prescribedAt: "2026-12-04T05:00:00.000Z" },
      ],
    };

    const firstDay = classifyMedicationRegimen({
      item: fiveDayAppt.prescription[0],
      appointment: fiveDayAppt,
      now: new Date("2026-12-04T05:01:00.000Z"), // 10:31 IST Dec 4
      timeZone: "Asia/Kolkata",
    });
    assert.equal(firstDay.status, "ACTIVE");
    assert.equal(firstDay.startDateStr, "2026-12-04");
    assert.equal(firstDay.endDateStr, "2026-12-08");

    const finalDayBeforeMidnight = classifyMedicationRegimen({
      item: fiveDayAppt.prescription[0],
      appointment: fiveDayAppt,
      now: new Date("2026-12-08T18:29:59.000Z"), // 23:59:59 IST Dec 8
      timeZone: "Asia/Kolkata",
    });
    assert.equal(finalDayBeforeMidnight.status, "ACTIVE");

    const expiredAtClinicMidnight = classifyMedicationRegimen({
      item: fiveDayAppt.prescription[0],
      appointment: fiveDayAppt,
      now: new Date("2026-12-08T18:30:00.000Z"), // 00:00:00 IST Dec 9
      timeZone: "Asia/Kolkata",
    });
    assert.equal(expiredAtClinicMidnight.status, "EXPIRED");

    // 1-day prescription active same day only
    const oneDay = classifyMedicationRegimen({
      item: { drug: "StatDose", days: 1, prescribedAt: "2026-12-04T10:00:00.000Z" },
      appointment: { status: "COMPLETED" },
      now: new Date("2026-12-04T18:20:00.000Z"), // Dec 4 23:50 IST
      timeZone: "Asia/Kolkata",
    });
    assert.equal(oneDay.status, "ACTIVE");
    assert.equal(oneDay.endDateStr, "2026-12-04");

    const oneDayNextMorning = classifyMedicationRegimen({
      item: { drug: "StatDose", days: 1, prescribedAt: "2026-12-04T10:00:00.000Z" },
      appointment: { status: "COMPLETED" },
      now: new Date("2026-12-04T19:00:00.000Z"), // Dec 5 00:30 IST
      timeZone: "Asia/Kolkata",
    });
    assert.equal(oneDayNextMorning.status, "EXPIRED");

    // Historical August 20, 2026 prescription for 30 days on Dec 4, 2026
    const augAppt = {
      status: "COMPLETED",
      slotStart: "2026-08-20T05:00:00.000Z",
      updatedAt: "2026-08-20T05:30:00.000Z",
      prescription: [{ drug: "Vitamin D", dose: "60000 IU", frequency: "once daily", days: 30 }],
    };
    const augClassified = classifyMedicationRegimen({
      item: augAppt.prescription[0],
      appointment: augAppt,
      now: new Date("2026-12-04T06:00:00.000Z"),
      timeZone: "Asia/Kolkata",
    });
    assert.equal(augClassified.startSource, "completedUpdatedAt");
    assert.equal(augClassified.startDateStr, "2026-08-20");
    assert.equal(augClassified.endDateStr, "2026-09-18");
    assert.equal(augClassified.status, "EXPIRED");

    // Missing or invalid durations -> UNKNOWN (never falsely ACTIVE or EXPIRED)
    for (const badDays of [null, undefined, "", 0, -2, "abc", 1.5]) {
      const unknown = classifyMedicationRegimen({
        item: { drug: "Test", days: badDays, prescribedAt: "2026-12-04T05:00:00.000Z" },
        appointment: { status: "COMPLETED" },
        now: new Date("2026-12-04T06:00:00.000Z"),
        timeZone: "Asia/Kolkata",
      });
      assert.equal(unknown.status, "UNKNOWN");
      assert.equal(unknown.isActive, false);
      assert.equal(unknown.isExpired, false);
    }

    // Frontend shared extractor matches backend counts accurately
    const frontendExtracted = extractClassifiedMedications([fiveDayAppt, augAppt], new Date("2026-12-04T12:00:00.000Z"));
    assert.equal(frontendExtracted.active.length, 1);
    assert.equal(frontendExtracted.expired.length, 1);
    assert.equal(frontendExtracted.unknown.length, 0);
  });

  it("4. Completion schedules medication reminders in clinic timezone under TZ=UTC without elapsed doses or extra days", async () => {
    // Subprocess guarantees clinicLocalToUtcDate works deterministically under TZ=UTC
    const tzScript = `
      import { addClinicDays, clinicLocalToUtcDate, getClinicDateStr } from './src/utils/timezone.js';
      import assert from 'node:assert/strict';
      const nowUtc = new Date('2026-12-04T09:30:00.000Z'); // 15:00 IST on Dec 4
      const todayIst = getClinicDateStr(nowUtc, 'Asia/Kolkata');
      assert.equal(todayIst, '2026-12-04');
      const d0Evening = clinicLocalToUtcDate(todayIst, '20:00', 0, 0, 'Asia/Kolkata');
      const d1Morning = clinicLocalToUtcDate(addClinicDays(todayIst, 1), '08:00', 0, 0, 'Asia/Kolkata');
      assert.equal(d0Evening.toISOString(), '2026-12-04T14:30:00.000Z'); // 20:00 IST != 20:00Z
      assert.equal(d1Morning.toISOString(), '2026-12-05T02:30:00.000Z'); // 08:00 IST != 08:00Z
    `;
    execFileSync(process.execPath, ["--input-type=module", "-e", tzScript], {
      env: { ...process.env, TZ: "UTC", CLINIC_TIMEZONE: "Asia/Kolkata" },
      stdio: "pipe",
    });

    // Live endpoint test: complete consultation with 2-day prescription -> strictly within d=0..1 and >= completion time
    const futureMonday = getFutureClinicDateStr(1, 7);
    const slot = getDoctorScheduleSlots(fixtures.doctor, futureMonday)[0];
    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slot,
        slotEnd: new Date(slot.getTime() + 30 * 60000),
        status: "BOOKED",
      },
    });

    const beforeComplete = new Date();
    const completeRes = await fetch(`${baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({
        clinicalNotes: "Acute pharyngitis",
        prescription: [{ drug: "Azithromycin", dose: "500mg", frequency: "twice daily", days: 2 }],
      }),
    });
    assert.equal(completeRes.status, 200);
    const completeBody = await completeRes.json();

    assert.ok(completeBody.prescription[0].prescribedAt);
    assert.ok(completeBody.prescriptionStartAt);
    assert.equal(completeBody.activeMedicationCount, 1);

    const dbReminders = await prisma.medicationReminder.findMany({
      where: { appointmentId: appt.id },
      orderBy: { scheduledAt: "asc" },
    });

    const startClinicDate = getClinicDateStr(beforeComplete);
    const endClinicDate = getClinicDateStr(clinicLocalToUtcDate(startClinicDate, "23:59", 59, 999));
    // Verify no elapsed first-day reminder and all reminders stay strictly inside days [0..1] in clinic TZ
    for (const r of dbReminders) {
      assert.ok(r.scheduledAt.getTime() > beforeComplete.getTime(), "Must not schedule elapsed dose times");
      const rClinicDate = getClinicDateStr(r.scheduledAt);
      const dayDiff =
        (Date.parse(`${rClinicDate}T00:00:00Z`) - Date.parse(`${startClinicDate}T00:00:00Z`)) / 86400000;
      assert.ok(dayDiff >= 0 && dayDiff <= 1, `Reminder date ${rClinicDate} exceeded 2-day period from ${endClinicDate}`);
    }
    assert.ok(dbReminders.length >= 2 && dbReminders.length <= 4);
  });

  it("5. Suppresses stale/expired medication reminders and stale reminder email retries while preserving appointment reminders", async () => {
    // 5a. Pure unit check for stale lag (> 60m) and ended prescription
    const recentDueOnEndedRx = shouldDispatchMedicationReminder({
      reminder: {
        drugName: "Amoxicillin",
        scheduledAt: new Date("2026-12-04T05:00:00.000Z"),
        createdAt: new Date("2026-08-20T05:00:00.000Z"),
      },
      appointment: {
        status: "COMPLETED",
        updatedAt: new Date("2026-08-20T05:00:00.000Z"),
        prescription: JSON.stringify([{ drug: "Amoxicillin", days: 30, prescribedAt: "2026-08-20T05:00:00.000Z" }]),
      },
      now: new Date("2026-12-04T05:05:00.000Z"),
    });
    assert.equal(recentDueOnEndedRx.allowed, false);
    assert.equal(recentDueOnEndedRx.reason, "PRESCRIPTION_PERIOD_ENDED");

    // 5b. DB integration: create stale (>2h old) reminder on active Rx AND recent reminder on expired Aug 2026 Rx
    const activeAppt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: new Date(Date.now() - 3600000),
        slotEnd: new Date(Date.now() - 1800000),
        status: "COMPLETED",
        prescription: JSON.stringify([{ drug: "ActiveMed", dose: "10mg", frequency: "twice daily", days: 5, prescribedAt: new Date().toISOString() }]),
      },
    });
    const staleReminder = await prisma.medicationReminder.create({
      data: {
        appointmentId: activeAppt.id,
        drugName: "ActiveMed",
        dose: "10mg",
        scheduledAt: new Date(Date.now() - 3 * 60 * 60 * 1000), // 3 hours late
        sent: false,
      },
    });

    const expiredAppt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient2.id,
        slotStart: new Date("2026-08-20T05:00:00.000Z"),
        slotEnd: new Date("2026-08-20T05:30:00.000Z"),
        status: "COMPLETED",
        prescription: JSON.stringify([{ drug: "OldMed", dose: "250mg", frequency: "once daily", days: 30, prescribedAt: "2026-08-20T05:00:00.000Z" }]),
      },
    });
    const expiredRxReminder = await prisma.medicationReminder.create({
      data: {
        appointmentId: expiredAppt.id,
        drugName: "OldMed",
        dose: "250mg",
        scheduledAt: new Date(Date.now() - 2 * 60 * 1000), // within 60m, but Rx ended Sept 2026!
        sent: false,
      },
    });

    // Also add 24h upcoming appointment to verify appointment reminders keep working
    const slot24h = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const upcomingAppt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slot24h,
        slotEnd: new Date(slot24h.getTime() + 30 * 60000),
        status: "BOOKED",
      },
    });

    await sendDueMedicationReminders();
    await sendDueAppointmentReminders();

    // Neither stale nor expired medication reminder may be sent or marked sent=true
    const dbStale = await prisma.medicationReminder.findUnique({ where: { id: staleReminder.id } });
    const dbExpired = await prisma.medicationReminder.findUnique({ where: { id: expiredRxReminder.id } });
    assert.equal(dbStale.sent, false);
    assert.equal(dbExpired.sent, false);
    const medLogs = await prisma.emailLog.count({ where: { type: "REMINDER" } });
    assert.equal(medLogs, 0);

    // 24h appointment reminder still succeeded cleanly
    const apptReminderLogs = await prisma.emailLog.count({
      where: { appointmentId: upcomingAppt.id, type: "APPOINTMENT_REMINDER", status: "SENT" },
    });
    assert.equal(apptReminderLogs, 1);

    // 5c. retryFailedEmails skips retrying failed REMINDER linked to an ended prescription without sending
    const failedExpiredRetry = await prisma.emailLog.create({
      data: {
        appointmentId: expiredAppt.id,
        toEmail: fixtures.patient2.email,
        subject: "Medication Reminder",
        body: "Old expired med",
        type: "REMINDER",
        status: "FAILED",
        attempts: 1,
        lastError: "SMTP glitch",
      },
    });
    let sentRetryCount = 0;
    setEmailTransportMock({
      sendMail: async () => {
        sentRetryCount++;
        return { messageId: "should-not-send" };
      },
    });

    await retryFailedEmails();
    assert.equal(sentRetryCount, 0);
    const updatedRetryLog = await prisma.emailLog.findUnique({ where: { id: failedExpiredRetry.id } });
    assert.equal(updatedRetryLog.status, "EXPIRED");
  });
});
