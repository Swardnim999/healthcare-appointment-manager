import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { startTestServer, getTestFixtures, resetDatabase, createToken, JWT_SECRET } from './helpers.js';
import prisma from '../src/utils/db.js';
import { defaultStore } from '../src/middleware/rateLimiter.js';

describe('Phase 4: Authorization & Security Tests', () => {
  let serverInstance;
  let baseUrl;
  let fixtures;

  before(async () => {
    serverInstance = await startTestServer();
    baseUrl = serverInstance.baseUrl;
    fixtures = await getTestFixtures();
  });

  after(async () => {
    if (serverInstance) await serverInstance.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase();
  });

  it('rejects unauthenticated requests to protected endpoints with 401', async () => {
    const res = await fetch(`${baseUrl}/appointments/patient/mine`);
    assert.equal(res.status, 401);
  });

  it('rejects malformed authorization header with 401', async () => {
    const headers = [
      'Bearer',
      'Basic 12345',
      'InvalidHeaderFormat',
      'Bearer ',
    ];
    for (const h of headers) {
      const res = await fetch(`${baseUrl}/appointments/patient/mine`, {
        headers: { Authorization: h },
      });
      assert.equal(res.status, 401);
    }
  });

  it('rejects invalid, forged, or expired JWT with 401', async () => {
    const forgedToken = jwt.sign({ id: fixtures.patient1.id, role: 'ADMIN' }, 'wrong-secret');
    const expiredToken = jwt.sign(
      { id: fixtures.patient1.id, role: 'PATIENT', exp: Math.floor(Date.now() / 1000) - 60 },
      JWT_SECRET
    );

    const res1 = await fetch(`${baseUrl}/admin/appointments`, {
      headers: { Authorization: `Bearer ${forgedToken}` },
    });
    assert.equal(res1.status, 401);

    const res2 = await fetch(`${baseUrl}/appointments/patient/mine`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(res2.status, 401);
  });

  it('prevents patient from accessing admin endpoints (403)', async () => {
    const res1 = await fetch(`${baseUrl}/admin/appointments`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(res1.status, 403);

    const res2 = await fetch(`${baseUrl}/admin/doctors/${fixtures.doctor.id}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ date: '2026-11-01', reason: 'Test' }),
    });
    assert.equal(res2.status, 403);
  });

  it("prevents patient from accessing or cancelling another patient's appointment (403)", async () => {
    // Create an appointment for Patient 1
    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: new Date('2026-11-02T03:30:00.000Z'),
        slotEnd: new Date('2026-11-02T04:00:00.000Z'),
        status: 'BOOKED',
      },
    });

    // Patient 2 attempts to cancel Patient 1's appointment
    const cancelRes = await fetch(`${baseUrl}/appointments/${appt.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.patient2.token}` },
    });
    assert.equal(cancelRes.status, 403);

    // Patient 2 attempts to reschedule Patient 1's appointment
    const rescheduleRes = await fetch(`${baseUrl}/appointments/${appt.id}/reschedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.patient2.token}` },
      body: JSON.stringify({ newSlotStart: '2026-11-02T04:00:00.000Z' }),
    });
    assert.equal(rescheduleRes.status, 403);
  });

  it("prevents doctor from completing or modifying another doctor's appointment (403)", async () => {
    // Appointment assigned to Doctor 1
    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: new Date('2026-11-02T03:30:00.000Z'),
        slotEnd: new Date('2026-11-02T04:00:00.000Z'),
        status: 'BOOKED',
      },
    });

    // Doctor 2 attempts to complete Doctor 1's appointment
    const completeRes = await fetch(`${baseUrl}/appointments/${appt.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor2.token}` },
      body: JSON.stringify({ clinicalNotes: 'Hacked notes', prescription: [] }),
    });
    assert.equal(completeRes.status, 403);
  });

  it('prevents privilege escalation: public registration strictly enforces PATIENT role', async () => {
    const docEmail = `attacker.doc.${Date.now()}@test.com`;
    const regDoctor = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Attacker Doctor',
        email: docEmail,
        password: 'Password123!',
        role: 'DOCTOR',
      }),
    });
    assert.equal(regDoctor.status, 201);
    const dataDoc = await regDoctor.json();
    assert.equal(dataDoc.user.role, 'PATIENT');

    const adminEmail = `attacker.admin.${Date.now()}@test.com`;
    const regAdmin = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Attacker Admin',
        email: adminEmail,
        password: 'Password123!',
        role: 'ADMIN',
      }),
    });
    assert.equal(regAdmin.status, 201);
    const dataAdmin = await regAdmin.json();
    assert.equal(dataAdmin.user.role, 'PATIENT');
  });

  it('BOOKED -> complete -> reload/fetch -> COMPLETED: persists to DB, appears in COMPLETED and rejects re-completion', async () => {
    // 1. Create a BOOKED appointment for doctor 1
    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: new Date('2026-11-02T05:00:00.000Z'),
        slotEnd: new Date('2026-11-02T05:30:00.000Z'),
        status: 'BOOKED',
        symptomText: 'Routine checkup and blood pressure monitoring',
      },
    });

    // 2. Doctor completes the appointment with clinical notes and prescription
    const completeRes = await fetch(`${baseUrl}/appointments/${appt.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({
        clinicalNotes: 'Blood pressure is normal (120/80). Continue current regimen.',
        prescription: [{ drug: 'Lisinopril', dose: '10mg', frequency: 'once daily', days: 30 }],
      }),
    });
    assert.equal(completeRes.status, 200);
    const completeData = await completeRes.json();
    assert.equal(completeData.status, 'COMPLETED');
    assert.ok(completeData.postVisitSummary);

    // 3. Verify in database directly
    const dbAppt = await prisma.appointment.findUnique({ where: { id: appt.id } });
    assert.equal(dbAppt.status, 'COMPLETED');
    assert.equal(dbAppt.clinicalNotes, 'Blood pressure is normal (120/80). Continue current regimen.');
    assert.ok(dbAppt.postVisitSummary);

    // 4. Fetch doctor's appointments via GET /doctor/mine (simulating page reload)
    const reloadRes = await fetch(`${baseUrl}/appointments/doctor/mine`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });
    assert.equal(reloadRes.status, 200);
    const doctorAppts = await reloadRes.json();
    const targetAppt = doctorAppts.find((a) => a.id === appt.id);
    assert.ok(targetAppt, 'Completed appointment must be returned by doctor/mine');
    assert.equal(targetAppt.status, 'COMPLETED', 'Appointment status must be COMPLETED on reload');
    assert.equal(targetAppt.prescription.length, 1);
    assert.equal(targetAppt.prescription[0].drug, 'Lisinopril');

    // 5. Verify query filtering by status
    const bookedOnlyRes = await fetch(`${baseUrl}/appointments/doctor/mine?status=BOOKED`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });
    const bookedAppts = await bookedOnlyRes.json();
    assert.ok(!bookedAppts.some((a) => a.id === appt.id), 'Completed appointment must not appear in BOOKED filter');

    const completedOnlyRes = await fetch(`${baseUrl}/appointments/doctor/mine?status=COMPLETED`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });
    const completedAppts = await completedOnlyRes.json();
    assert.ok(completedAppts.some((a) => a.id === appt.id), 'Completed appointment must appear in COMPLETED filter');

    // 6. Attempting to complete already-completed appointment again must be rejected with 400
    const reCompleteRes = await fetch(`${baseUrl}/appointments/${appt.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ clinicalNotes: 'Trying again', prescription: [] }),
    });
    assert.equal(reCompleteRes.status, 400);
  });

  it('PATCH /doctors/me/schedule: enforces authorization and validates schedule inputs', async () => {
    // 1. Unauthenticated -> 401
    const unauthRes = await fetch(`${baseUrl}/doctors/me/schedule`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slotDurationMin: 20 }),
    });
    assert.equal(unauthRes.status, 401);

    // 2. Patient role -> 403
    const patientRes = await fetch(`${baseUrl}/doctors/me/schedule`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ slotDurationMin: 20 }),
    });
    assert.equal(patientRes.status, 403);

    // 3. Invalid slot duration -> 400
    const invalidSlotRes = await fetch(`${baseUrl}/doctors/me/schedule`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ slotDurationMin: 5 }), // < 10
    });
    assert.equal(invalidSlotRes.status, 400);

    // 4. Invalid start/end time (start >= end) -> 400
    const invalidTimesRes = await fetch(`${baseUrl}/doctors/me/schedule`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({
        workingHours: {
          mon: ['17:00', '09:00'], // start > end
        },
      }),
    });
    assert.equal(invalidTimesRes.status, 400);

    // 5. Empty working hours (all disabled) -> 400
    const emptyDaysRes = await fetch(`${baseUrl}/doctors/me/schedule`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({
        workingHours: {},
      }),
    });
    assert.equal(emptyDaysRes.status, 400);

    // 6. Valid schedule update -> 200 and persists to DB
    const validSchedule = {
      mon: ['08:30', '16:30'],
      wed: ['10:00', '18:00'],
      fri: ['09:00', '13:00'],
    };
    const updateRes = await fetch(`${baseUrl}/doctors/me/schedule`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({
        slotDurationMin: 20,
        workingHours: validSchedule,
      }),
    });
    assert.equal(updateRes.status, 200);
    const updateData = await updateRes.json();
    assert.equal(updateData.slotDurationMin, 20);
    assert.deepEqual(updateData.workingHours, validSchedule);

    // 7. Verify via GET /doctors/me
    const meRes = await fetch(`${baseUrl}/doctors/me`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    assert.equal(meData.slotDurationMin, 20);
    assert.deepEqual(meData.workingHours, validSchedule);

    // 8. Verify DB directly
    const dbDoctor = await prisma.doctorProfile.findUnique({
      where: { userId: fixtures.doctor.user.id },
    });
    assert.equal(dbDoctor.slotDurationMin, 20);
    assert.deepEqual(JSON.parse(dbDoctor.workingHours), validSchedule);
  });

  it('enforces cancellation state invariant: only BOOKED appointments can be cancelled', async () => {
    // 1. BOOKED -> CANCELLED succeeds
    const bookedAppt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: new Date('2026-11-03T03:30:00.000Z'),
        slotEnd: new Date('2026-11-03T04:00:00.000Z'),
        status: 'BOOKED',
      },
    });

    const cancelRes = await fetch(`${baseUrl}/appointments/${bookedAppt.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(cancelRes.status, 200);
    const cancelData = await cancelRes.json();
    assert.equal(cancelData.status, 'CANCELLED');

    // 2. CANCELLED -> CANCELLED returns 400
    const reCancelRes = await fetch(`${baseUrl}/appointments/${bookedAppt.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(reCancelRes.status, 400);
    const reCancelData = await reCancelRes.json();
    assert.match(reCancelData.error, /Cannot cancel appointment in 'CANCELLED' status/i);

    // Verify DB remains CANCELLED
    const dbCancelled = await prisma.appointment.findUnique({ where: { id: bookedAppt.id } });
    assert.equal(dbCancelled.status, 'CANCELLED');

    // 3. COMPLETED -> CANCELLED returns 400
    const completedAppt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: new Date('2026-11-03T04:30:00.000Z'),
        slotEnd: new Date('2026-11-03T05:00:00.000Z'),
        status: 'COMPLETED',
        clinicalNotes: 'Intact clinical notes for consultation',
        prescription: JSON.stringify([{ drug: 'Amoxicillin', dose: '500mg', frequency: '3 times a day', days: 7 }]),
        postVisitSummary: JSON.stringify({ summary: 'Patient recovered well.' }),
      },
    });

    const cancelCompletedRes = await fetch(`${baseUrl}/appointments/${completedAppt.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(cancelCompletedRes.status, 400);
    const cancelCompletedData = await cancelCompletedRes.json();
    assert.match(cancelCompletedData.error, /Cannot cancel appointment in 'COMPLETED' status/i);

    // 4. Verify completed record in DB is completely untouched
    const dbCompleted = await prisma.appointment.findUnique({ where: { id: completedAppt.id } });
    assert.equal(dbCompleted.status, 'COMPLETED');
    assert.equal(dbCompleted.clinicalNotes, 'Intact clinical notes for consultation');
    assert.ok(dbCompleted.prescription.includes('Amoxicillin'));
    assert.ok(dbCompleted.postVisitSummary.includes('Patient recovered well.'));
  });

  it('GET /api/admin/doctors never exposes passwordHash anywhere in response payload', async () => {
    const res = await fetch(`${baseUrl}/admin/doctors`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(res.status, 200);
    const rawText = await res.text();
    assert.equal(rawText.includes('passwordHash'), false, 'Response payload must not contain passwordHash key or value');

    const doctors = JSON.parse(rawText);
    assert.ok(Array.isArray(doctors) && doctors.length > 0);
    for (const doc of doctors) {
      assert.equal(doc.user.passwordHash, undefined);
      assert.ok(doc.user.id);
      assert.ok(doc.user.name);
      assert.ok(doc.user.email);
      assert.equal(doc.user.role, 'DOCTOR');
    }
  });

  it('normalizes doctor display names preventing duplicate Dr. Dr.', async () => {
    const { formatDoctorDisplayName } = await import('../src/utils/formatters.js');
    assert.equal(formatDoctorDisplayName('Dr. Anjali Rao'), 'Dr. Anjali Rao');
    assert.equal(formatDoctorDisplayName('Anjali Rao'), 'Dr. Anjali Rao');
    assert.equal(formatDoctorDisplayName('dr. John Smith'), 'Dr. John Smith');
    assert.equal(formatDoctorDisplayName('Dr Marcus Vance'), 'Dr. Marcus Vance');
    assert.equal(formatDoctorDisplayName(''), 'Doctor');
  });

  describe('Developer Demo Access & Evaluator Credentials', () => {
    it('Patient demo login (patient@clinic.test / Patient@123) authenticates and returns PATIENT role', async () => {
      const res = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'patient@clinic.test', password: 'Patient@123' }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(data.token);
      assert.equal(data.user.role, 'PATIENT');
      assert.equal(data.user.email, 'patient@clinic.test');
    });

    it('Doctor demo login (dr.rao@clinic.test / Doctor@123) authenticates and returns DOCTOR role', async () => {
      const res = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'dr.rao@clinic.test', password: 'Doctor@123' }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(data.token);
      assert.equal(data.user.role, 'DOCTOR');
      assert.equal(data.user.email, 'dr.rao@clinic.test');
    });

    it('Admin demo login (admin@clinic.test / Admin@123) authenticates and returns ADMIN role', async () => {
      const res = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@clinic.test', password: 'Admin@123' }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(data.token);
      assert.equal(data.user.role, 'ADMIN');
      assert.equal(data.user.email, 'admin@clinic.test');
    });

    it('Rejects demo account login when password is incorrect (401 Invalid credentials)', async () => {
      const res = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'patient@clinic.test', password: 'WrongPassword999!' }),
      });
      assert.equal(res.status, 401);
      const data = await res.json();
      assert.equal(data.error, 'Invalid credentials');
    });
  });

  describe('Authentication Rate Limiter & Account Isolation', () => {
    beforeEach(() => {
      defaultStore.reset();
    });

    it('repeated failed login attempts for a specific account are rate limited with 429', async () => {
      let hit429 = false;
      let lastBody = null;
      let retryAfterHeader = null;

      for (let i = 0; i < 17; i++) {
        const res = await fetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-test-rate-limit': 'true',
          },
          body: JSON.stringify({ email: 'brute-target@clinic.test', password: 'WrongPassword!' }),
        });

        if (res.status === 429) {
          hit429 = true;
          retryAfterHeader = res.headers.get('retry-after');
          lastBody = await res.json();
          break;
        }
      }

      assert.ok(hit429, 'Expected HTTP 429 after exceeding max login failure attempts');
      assert.equal(lastBody.code, 'AUTH_RATE_LIMIT_EXCEEDED');
      assert.equal(lastBody.error, 'Too many authentication attempts. Please try again in 15 minutes.');
      assert.ok(lastBody.retryAfterSeconds >= 1);
      assert.ok(lastBody.requestId);
      assert.ok(retryAfterHeader);
    });

    it('successful authentication works normally and resets failure counts', async () => {
      // 1. Send 3 failed attempts
      for (let i = 0; i < 3; i++) {
        const failRes = await fetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-test-rate-limit': 'true',
          },
          body: JSON.stringify({ email: 'patient@clinic.test', password: 'WrongPassword!' }),
        });
        assert.equal(failRes.status, 401);
      }

      // 2. Send successful login
      const successRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-rate-limit': 'true',
        },
        body: JSON.stringify({ email: 'patient@clinic.test', password: 'Patient@123' }),
      });
      assert.equal(successRes.status, 200);
      const successData = await successRes.json();
      assert.ok(successData.token);

      // 3. Confirm that bucket is reset and user can continue authenticating without 429
      const nextRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-rate-limit': 'true',
        },
        body: JSON.stringify({ email: 'patient@clinic.test', password: 'Patient@123' }),
      });
      assert.equal(nextRes.status, 200);
    });

    it('different accounts are not unnecessarily blocked by attempts against another account', async () => {
      // 1. Lock out account A (brute-target@clinic.test)
      for (let i = 0; i < 17; i++) {
        await fetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-test-rate-limit': 'true',
          },
          body: JSON.stringify({ email: 'brute-target@clinic.test', password: 'BadPassword!' }),
        });
      }

      // Verify Account A is locked out
      const lockedRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-rate-limit': 'true',
        },
        body: JSON.stringify({ email: 'brute-target@clinic.test', password: 'BadPassword!' }),
      });
      assert.equal(lockedRes.status, 429);

      // 2. Doctor and Admin accounts from the SAME IP remain completely accessible
      const doctorRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-rate-limit': 'true',
        },
        body: JSON.stringify({ email: 'dr.rao@clinic.test', password: 'Doctor@123' }),
      });
      assert.equal(doctorRes.status, 200, 'Doctor login must not be blocked by attacks on a different account');

      const adminRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-rate-limit': 'true',
        },
        body: JSON.stringify({ email: 'admin@clinic.test', password: 'Admin@123' }),
      });
      assert.equal(adminRes.status, 200, 'Admin login must not be blocked by attacks on a different account');
    });

    it('rate-limit responses remain strictly sanitized without internal details or stack traces', async () => {
      for (let i = 0; i < 17; i++) {
        const res = await fetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-test-rate-limit': 'true',
          },
          body: JSON.stringify({ email: 'sanitize-check@clinic.test', password: 'BadPassword!' }),
        });
        if (res.status === 429) {
          const body = await res.json();
          assert.equal(body.code, 'AUTH_RATE_LIMIT_EXCEEDED');
          assert.ok(body.requestId);
          assert.ok(body.retryAfterSeconds);
          assert.equal(body.stack, undefined);
          assert.equal(body._devStack, undefined);
          assert.equal(body.sql, undefined);
          assert.equal(body.internal, undefined);
          break;
        }
      }
    });
  });
});
