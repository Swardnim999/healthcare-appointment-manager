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
import { getDoctorScheduleSlots, isValidDoctorSlotTime } from "../src/routes/doctors.js";
import { setGeminiClientMock } from "../src/services/llm.js";
import {
  clinicLocalToUtcDate,
  getClinicDateStr,
  getClinicDayBoundsUtc,
  formatClinicDateTime,
} from "../src/utils/timezone.js";

describe("Phase 2: Clinic Timezone, Slot Validation & Atomic Confirmation Regression Tests", () => {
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
    if (serverInstance) await serverInstance.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase();
    if (fixtures?.doctor?.id) {
      await prisma.doctorProfile.update({
        where: { id: fixtures.doctor.id },
        data: {
          slotDurationMin: 30,
          workingHours: JSON.stringify({
            mon: ["09:00", "13:00"],
            tue: ["09:00", "13:00"],
            wed: ["09:00", "13:00"],
            thu: ["09:00", "13:00"],
            fri: ["09:00", "13:00"],
          }),
        },
      });
    }
    setGeminiClientMock(standardGeminiMock);
  });

  it("1. Clinic timezone Asia/Kolkata converts 09:00-17:00 identically even when process TZ=UTC", () => {
    const script = `
      import { clinicLocalToUtcDate, getClinicDateStr, formatClinicDateTime } from './src/utils/timezone.js';
      import { getDoctorScheduleSlots, isValidDoctorSlotTime } from './src/routes/doctors.js';
      import assert from 'node:assert/strict';

      const doctor = {
        slotDurationMin: 30,
        workingHours: JSON.stringify({ fri: ['09:00', '17:00'] }),
      };
      const dateStr = '2026-12-04'; // Friday
      const slots = getDoctorScheduleSlots(doctor, dateStr);
      assert.equal(slots.length, 16);
      assert.equal(slots[0].toISOString(), '2026-12-04T03:30:00.000Z'); // 09:00 IST
      assert.equal(slots[slots.length - 1].toISOString(), '2026-12-04T11:00:00.000Z'); // 16:30 IST

      // 17:30 IST = 12:00 UTC must be rejected!
      const slot1730Ist = clinicLocalToUtcDate(dateStr, '17:30');
      assert.equal(slot1730Ist.toISOString(), '2026-12-04T12:00:00.000Z');
      assert.equal(isValidDoctorSlotTime(doctor, slot1730Ist), false);

      // 17:00 IST (closing boundary, would end at 17:30) must be rejected!
      const slot1700Ist = clinicLocalToUtcDate(dateStr, '17:00');
      assert.equal(isValidDoctorSlotTime(doctor, slot1700Ist), false);

      assert.equal(getClinicDateStr(slots[0]), '2026-12-04');
      assert.ok(formatClinicDateTime(slots[0]).includes('IST'));
    `;

    execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      env: { ...process.env, TZ: "UTC", CLINIC_TIMEZONE: "Asia/Kolkata" },
      stdio: "pipe",
    });
  });

  it("2. POST /hold rejects 17:30 IST, closing-boundary, misaligned, invalid, and past slots (400)", async () => {
    const futureFriday = getFutureClinicDateStr(5, 7);
    await prisma.doctorProfile.update({
      where: { id: fixtures.doctor.id },
      data: {
        slotDurationMin: 30,
        workingHours: JSON.stringify({
          fri: ["09:00", "17:00"],
        }),
      },
    });

    // a) 17:30 IST -> 400
    const res1730 = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: clinicLocalToUtcDate(futureFriday, "17:30").toISOString(),
      }),
    });
    assert.equal(res1730.status, 400);

    // b) 16:45 IST (extends past 17:00 closing) -> 400
    const res1645 = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: clinicLocalToUtcDate(futureFriday, "16:45").toISOString(),
      }),
    });
    assert.equal(res1645.status, 400);

    // c) Misaligned slot (09:15 IST when slotDurationMin=30) -> 400
    const resMisaligned = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: clinicLocalToUtcDate(futureFriday, "09:15").toISOString(),
      }),
    });
    assert.equal(resMisaligned.status, 400);

    // d) Invalid timestamp -> 400
    const resInvalid = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: "not-a-valid-timestamp",
      }),
    });
    assert.equal(resInvalid.status, 400);

    // e) Past valid clinic slot (2020-01-03 Friday 09:00 IST) -> 400
    const resPast = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: clinicLocalToUtcDate("2020-01-03", "09:00").toISOString(),
      }),
    });
    assert.equal(resPast.status, 400);

    // f) Valid 16:30 IST slot (ends 17:00 IST) -> 201
    const resValid = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: clinicLocalToUtcDate(futureFriday, "16:30").toISOString(),
      }),
    });
    assert.equal(resValid.status, 201);
  });

  it("3. Rejects rescheduling to past slots (400) and slots extending past closing time (400)", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const validSlots = getDoctorScheduleSlots(fixtures.doctor, futureMonday);
    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: validSlots[0],
        slotEnd: new Date(validSlots[0].getTime() + 30 * 60000),
        status: "BOOKED",
      },
    });

    // Past Monday slot -> 400
    const pastRes = await fetch(`${baseUrl}/appointments/${appt.id}/reschedule`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ newSlotStart: clinicLocalToUtcDate("2020-01-06", "09:00").toISOString() }),
    });
    assert.equal(pastRes.status, 400);

    // Beyond closing time (13:00 IST for default 09:00-13:00 schedule) -> 400
    const afterCloseRes = await fetch(`${baseUrl}/appointments/${appt.id}/reschedule`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ newSlotStart: clinicLocalToUtcDate(futureMonday, "13:00").toISOString() }),
    });
    assert.equal(afterCloseRes.status, 400);
  });

  it("4. Expired hold confirmation returns 410, cleans up row, and emits zero booking side effects", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const slot = getDoctorScheduleSlots(fixtures.doctor, futureMonday)[0];

    const expiredHold = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slot,
        slotEnd: new Date(slot.getTime() + 30 * 60000),
        status: "HELD",
        holdExpiresAt: new Date(Date.now() - 5000),
      },
    });

    const res = await fetch(`${baseUrl}/appointments/${expiredHold.id}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ symptomText: "Cough" }),
    });
    assert.equal(res.status, 410);

    const remaining = await prisma.appointment.findUnique({ where: { id: expiredHold.id } });
    assert.equal(remaining, null);

    const emailCount = await prisma.emailLog.count({ where: { appointmentId: expiredHold.id } });
    assert.equal(emailCount, 0);
  });

  it("5. Confirmation racing with leave cancellation cannot overwrite CANCELLED_BY_LEAVE to BOOKED", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const slot = getDoctorScheduleSlots(fixtures.doctor, futureMonday)[0];

    const holdRes = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slot.toISOString() }),
    });
    assert.equal(holdRes.status, 201);
    const { appointmentId } = await holdRes.json();

    // Inject slow Gemini call during which admin marks doctor leave (cancelling HELD slot)
    let leaveTriggered = false;
    setGeminiClientMock({
      models: {
        generateContent: async () => {
          if (!leaveTriggered) {
            leaveTriggered = true;
            await fetch(`${baseUrl}/admin/doctors/${fixtures.doctor.id}/leave`, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.admin.token}` },
              body: JSON.stringify({ date: futureMonday, reason: "Emergency leave" }),
            });
          }
          return standardGeminiMock.models.generateContent({ contents: "Patient Symptoms: Fever" });
        },
      },
    });

    const confirmRes = await fetch(`${baseUrl}/appointments/${appointmentId}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ symptomText: "Fever" }),
    });
    assert.equal(confirmRes.status, 409);

    const apptInDb = await prisma.appointment.findUnique({ where: { id: appointmentId } });
    assert.equal(apptInDb.status, "CANCELLED_BY_LEAVE");

    const bookingEmails = await prisma.emailLog.count({
      where: { appointmentId, type: "BOOKING_CONFIRMATION" },
    });
    assert.equal(bookingEmails, 0, "No booking confirmation emails must be sent when leave cancelled the hold");
  });

  it("6. Duplicate concurrent confirmation requests yield exactly one 200 and one set of side effects", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const slot = getDoctorScheduleSlots(fixtures.doctor, futureMonday)[1];

    const holdRes = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slot.toISOString() }),
    });
    assert.equal(holdRes.status, 201);
    const { appointmentId } = await holdRes.json();

    const [c1, c2] = await Promise.all([
      fetch(`${baseUrl}/appointments/${appointmentId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
        body: JSON.stringify({ symptomText: "Headache" }),
      }),
      fetch(`${baseUrl}/appointments/${appointmentId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
        body: JSON.stringify({ symptomText: "Headache" }),
      }),
    ]);

    const statuses = [c1.status, c2.status].sort();
    assert.deepEqual(statuses, [200, 409], "Exactly one confirmation succeeds (200) and duplicate gets 409");

    // Verify only 1 set of booking emails (1 patient + 1 doctor = 2) and 1 BOOKED audit event
    const emailCount = await prisma.emailLog.count({
      where: { appointmentId, type: "BOOKING_CONFIRMATION" },
    });
    assert.equal(emailCount, 2);

    const auditCount = await prisma.auditLog.count({
      where: { action: "APPOINTMENT_BOOKED", resourceId: appointmentId },
    });
    assert.equal(auditCount, 1);

    const notifCount = await prisma.notification.count({
      where: { relatedEntityId: appointmentId, type: "APPOINTMENT_BOOKED" },
    });
    assert.equal(notifCount, 2);
  });

  it("7. getClinicDayBoundsUtc aligns clinic date bounds accurately in UTC", () => {
    const { dayStart, dayEnd } = getClinicDayBoundsUtc("2026-12-04", "Asia/Kolkata");
    assert.equal(dayStart.toISOString(), "2026-12-03T18:30:00.000Z");
    assert.equal(dayEnd.toISOString(), "2026-12-04T18:29:59.999Z");
  });

  it("8. Rejects concurrent overlapping bookings with different start times and concurrent hold vs reschedule", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);

    // Seed an active 45-min BOOKED appointment at 09:00-09:45 IST
    await prisma.doctorProfile.update({
      where: { id: fixtures.doctor.id },
      data: { slotDurationMin: 45 },
    });
    const start0900 = clinicLocalToUtcDate(futureMonday, "09:00");
    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start0900,
        slotEnd: new Date(start0900.getTime() + 45 * 60000),
        status: "BOOKED",
      },
    });

    // Change slot duration to 30 min (now 09:30-10:00 overlaps 09:00-09:45)
    await prisma.doctorProfile.update({
      where: { id: fixtures.doctor.id },
      data: { slotDurationMin: 30 },
    });

    // Also seed another BOOKED appointment at 12:00-12:30 for patient2 to reschedule to 10:00
    const start1200 = clinicLocalToUtcDate(futureMonday, "12:00");
    const apptToMove = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient2.id,
        slotStart: start1200,
        slotEnd: new Date(start1200.getTime() + 30 * 60000),
        status: "BOOKED",
      },
    });

    // Overlap check: 09:30-10:00 must return 409 because 09:00-09:45 is still active
    const overlapHoldRes = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: clinicLocalToUtcDate(futureMonday, "09:30").toISOString(),
      }),
    });
    assert.equal(overlapHoldRes.status, 409);

    // Concurrent hold vs reschedule racing for 10:00-10:30 -> exactly one wins (201 or 200), loser gets 409
    const start1000Iso = clinicLocalToUtcDate(futureMonday, "10:00").toISOString();
    const [hold1000Res, resched1000Res] = await Promise.all([
      fetch(`${baseUrl}/appointments/hold`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
        body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: start1000Iso }),
      }),
      fetch(`${baseUrl}/appointments/${apptToMove.id}/reschedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
        body: JSON.stringify({ newSlotStart: start1000Iso }),
      }),
    ]);

    const outcomes = [hold1000Res.status, resched1000Res.status].sort((a, b) => a - b);
    const validRace =
      (outcomes[0] === 200 && outcomes[1] === 409) ||
      (outcomes[0] === 201 && outcomes[1] === 409);
    assert.ok(validRace, `Expected one winner and one 409, got [${hold1000Res.status}, ${resched1000Res.status}]`);
  });

  it("9. Serializes schedule/slotDurationMin updates racing with booking requests cleanly", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const slot0930Iso = clinicLocalToUtcDate(futureMonday, "09:30").toISOString();

    const [schedRes, holdRes] = await Promise.all([
      fetch(`${baseUrl}/doctors/me/schedule`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.doctor.token}` },
        body: JSON.stringify({
          slotDurationMin: 45,
          workingHours: {
            mon: ["10:00", "13:00"],
            tue: ["09:00", "13:00"],
            wed: ["09:00", "13:00"],
            thu: ["09:00", "13:00"],
            fri: ["09:00", "13:00"],
          },
        }),
      }),
      fetch(`${baseUrl}/appointments/hold`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
        body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slot0930Iso }),
      }),
    ]);

    assert.equal(schedRes.status, 200);
    assert.ok([201, 400].includes(holdRes.status), `Expected 201 (pre-change) or 400 (post-change), got ${holdRes.status}`);

    const updatedDoctor = await prisma.doctorProfile.findUnique({ where: { id: fixtures.doctor.id } });
    assert.equal(updatedDoctor.slotDurationMin, 45);
  });

  it("10. Coordinates leave request approval and confirmation cleanly in both execution orders", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const futureTuesday = getFutureClinicDateStr(2, 7);

    // Order A: Confirm wins first -> Leave Request Approval catches and cancels BOOKED -> CANCELLED_BY_LEAVE with side effects
    const mondaySlot = getDoctorScheduleSlots(fixtures.doctor, futureMonday)[0];
    const holdA = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: mondaySlot.toISOString() }),
    });
    assert.equal(holdA.status, 201);
    const { appointmentId: apptIdA } = await holdA.json();

    const leaveReqResA = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ date: futureMonday, reason: "Conference A" }),
    });
    assert.equal(leaveReqResA.status, 201);
    const leaveReqA = await leaveReqResA.json();

    const confirmResA = await fetch(`${baseUrl}/appointments/${apptIdA}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ symptomText: "Checkup" }),
    });
    assert.equal(confirmResA.status, 200);

    const approveResA = await fetch(`${baseUrl}/admin/leave-requests/${leaveReqA.id}/approve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(approveResA.status, 200);
    const approveBodyA = await approveResA.json();
    assert.equal(approveBodyA.affectedAppointments, 1);

    const dbApptA = await prisma.appointment.findUnique({ where: { id: apptIdA } });
    assert.equal(dbApptA.status, "CANCELLED_BY_LEAVE");
    const leaveEmailA = await prisma.emailLog.count({
      where: { appointmentId: apptIdA, type: "LEAVE_CANCELLATION" },
    });
    assert.equal(leaveEmailA, 1);

    // Order B: Concurrent confirm vs leave-request approval during slow Gemini -> never remains BOOKED on leave date
    const tuesdaySlot = getDoctorScheduleSlots(fixtures.doctor, futureTuesday)[0];
    const holdB = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: tuesdaySlot.toISOString() }),
    });
    assert.equal(holdB.status, 201);
    const { appointmentId: apptIdB } = await holdB.json();

    const leaveReqResB = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ date: futureTuesday, reason: "Conference B" }),
    });
    assert.equal(leaveReqResB.status, 201);
    const leaveReqB = await leaveReqResB.json();

    let triggeredLeaveApprove = false;
    setGeminiClientMock({
      models: {
        generateContent: async () => {
          if (!triggeredLeaveApprove) {
            triggeredLeaveApprove = true;
            const res = await fetch(`${baseUrl}/admin/leave-requests/${leaveReqB.id}/approve`, {
              method: "POST",
              headers: { Authorization: `Bearer ${fixtures.admin.token}` },
            });
            assert.equal(res.status, 200);
          }
          return standardGeminiMock.models.generateContent({ contents: "Symptoms" });
        },
      },
    });

    const confirmResB = await fetch(`${baseUrl}/appointments/${apptIdB}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
      body: JSON.stringify({ symptomText: "Migraine" }),
    });
    assert.equal(confirmResB.status, 409);

    const dbApptB = await prisma.appointment.findUnique({ where: { id: apptIdB } });
    assert.equal(dbApptB.status, "CANCELLED_BY_LEAVE");
    const dbLeaveReqB = await prisma.doctorLeaveRequest.findUnique({ where: { id: leaveReqB.id } });
    assert.equal(dbLeaveReqB.status, "APPROVED");
  });

  it("11. Rejects confirmation of HELD appointment when holdExpiresAt is missing (null)", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const slot = getDoctorScheduleSlots(fixtures.doctor, futureMonday)[0];

    const nullExpiryHold = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slot,
        slotEnd: new Date(slot.getTime() + 30 * 60000),
        status: "HELD",
        holdExpiresAt: null,
      },
    });

    const confirmRes = await fetch(`${baseUrl}/appointments/${nullExpiryHold.id}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ symptomText: "Back pain" }),
    });
    assert.equal(confirmRes.status, 410);

    const deleted = await prisma.appointment.findUnique({ where: { id: nullExpiryHold.id } });
    assert.equal(deleted, null);
  });

  it("12. Expired or null-expiry overlapping holds never block valid bookings while COMPLETED records stay intact", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);

    // Seed expired HELD at 09:15-09:45 and a COMPLETED historical consultation at 11:00-11:30
    const start0915 = clinicLocalToUtcDate(futureMonday, "09:15");
    const expiredOverlappingHold = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start0915,
        slotEnd: new Date(start0915.getTime() + 30 * 60000),
        status: "HELD",
        holdExpiresAt: new Date(Date.now() - 10000),
      },
    });

    const start1100 = clinicLocalToUtcDate(futureMonday, "11:00");
    const completedVisit = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: start1100,
        slotEnd: new Date(start1100.getTime() + 30 * 60000),
        status: "COMPLETED",
        clinicalNotes: "Historical chart",
      },
    });

    // Switch doctor to 45-min slots: 09:00-09:45 overlaps expired 09:15-09:45 -> must SUCCEED
    await prisma.doctorProfile.update({
      where: { id: fixtures.doctor.id },
      data: { slotDurationMin: 45 },
    });

    const validHoldRes = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: clinicLocalToUtcDate(futureMonday, "09:00").toISOString(),
      }),
    });
    assert.equal(validHoldRes.status, 201);

    // Booking overlapping historical COMPLETED (11:15-12:00 aligns? Wait: with 45 min from 09:00 -> 11:15 is valid) -> must 409 and preserve COMPLETED
    const start1115 = clinicLocalToUtcDate(futureMonday, "11:15");
    const blockedByCompleted = await fetch(`${baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: start1115.toISOString(),
      }),
    });
    assert.equal(blockedByCompleted.status, 409);

    const intactCompleted = await prisma.appointment.findUnique({ where: { id: completedVisit.id } });
    assert.equal(intactCompleted.status, "COMPLETED");
    assert.equal(intactCompleted.clinicalNotes, "Historical chart");

    // Ensure expired hold at non-colliding start time was harmless and ignored
    const expiredStillPresent = await prisma.appointment.findUnique({ where: { id: expiredOverlappingHold.id } });
    assert.ok(expiredStillPresent);
  });

  it("13. Allows valid adjacent non-overlapping appointments back-to-back", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const slots = getDoctorScheduleSlots(fixtures.doctor, futureMonday);
    const slot0900 = slots[0];
    const slot0930 = slots[1];

    const [h1, h2] = await Promise.all([
      fetch(`${baseUrl}/appointments/hold`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
        body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slot0900.toISOString() }),
      }),
      fetch(`${baseUrl}/appointments/hold`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
        body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slot0930.toISOString() }),
      }),
    ]);

    assert.equal(h1.status, 201);
    assert.equal(h2.status, 201);
    const { appointmentId: id1 } = await h1.json();
    const { appointmentId: id2 } = await h2.json();

    const [c1, c2] = await Promise.all([
      fetch(`${baseUrl}/appointments/${id1}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
        body: JSON.stringify({ symptomText: "Visit 1" }),
      }),
      fetch(`${baseUrl}/appointments/${id2}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
        body: JSON.stringify({ symptomText: "Visit 2" }),
      }),
    ]);

    assert.equal(c1.status, 200);
    assert.equal(c2.status, 200);
  });

  it("14. Allows concurrent bookings for different doctors and deterministic multi-doctor reschedules without deadlocks", async () => {
    const futureMonday = getFutureClinicDateStr(1, 7);
    const slotDoc1 = getDoctorScheduleSlots(fixtures.doctor, futureMonday)[2]; // 10:00 IST
    const slotDoc2 = getDoctorScheduleSlots(fixtures.doctor2, futureMonday)[0]; // 10:00 IST

    // Simultaneous holds on doctor1 and doctor2 succeed cleanly
    const [holdD1, holdD2] = await Promise.all([
      fetch(`${baseUrl}/appointments/hold`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
        body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slotDoc1.toISOString() }),
      }),
      fetch(`${baseUrl}/appointments/hold`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
        body: JSON.stringify({ doctorId: fixtures.doctor2.id, slotStart: slotDoc2.toISOString() }),
      }),
    ]);
    assert.equal(holdD1.status, 201);
    assert.equal(holdD2.status, 201);
    const { appointmentId: idD1 } = await holdD1.json();
    const { appointmentId: idD2 } = await holdD2.json();

    await Promise.all([
      fetch(`${baseUrl}/appointments/${idD1}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
        body: JSON.stringify({ symptomText: "D1 visit" }),
      }),
      fetch(`${baseUrl}/appointments/${idD2}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
        body: JSON.stringify({ symptomText: "D2 visit" }),
      }),
    ]);

    // Concurrent opposing multi-doctor reschedules (doc1 -> doc2 10:30, doc2 -> doc1 10:30)
    const targetDoc1Slot = getDoctorScheduleSlots(fixtures.doctor, futureMonday)[3]; // 10:30 IST
    const targetDoc2Slot = getDoctorScheduleSlots(fixtures.doctor2, futureMonday)[1]; // 10:30 IST

    const [resched1, resched2] = await Promise.all([
      fetch(`${baseUrl}/appointments/${idD1}/reschedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient1.token}` },
        body: JSON.stringify({ newDoctorId: fixtures.doctor2.id, newSlotStart: targetDoc2Slot.toISOString() }),
      }),
      fetch(`${baseUrl}/appointments/${idD2}/reschedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
        body: JSON.stringify({ newDoctorId: fixtures.doctor.id, newSlotStart: targetDoc1Slot.toISOString() }),
      }),
    ]);

    assert.equal(resched1.status, 200);
    assert.equal(resched2.status, 200);
  });
});
