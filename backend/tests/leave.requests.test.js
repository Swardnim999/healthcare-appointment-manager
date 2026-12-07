import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, getTestFixtures, resetDatabase, getFutureClinicDateStr } from './helpers.js';
import prisma from '../src/utils/db.js';
import { getDoctorScheduleSlots } from '../src/routes/doctors.js';

describe('Phase 4: Doctor Leave Requests & Admin Approval Workflow', () => {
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

  it('allows doctor to submit leave request, validates input, and prevents duplicates', async () => {
    const futureDate = getFutureClinicDateStr(1, 14); // Future Monday

    // 1. Unauthenticated request rejected with 401
    const unauthRes = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: futureDate, reason: 'Conference' }),
    });
    assert.equal(unauthRes.status, 401);

    // 2. Patient rejected with 403
    const patientRes = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ date: futureDate, reason: 'Conference' }),
    });
    assert.equal(patientRes.status, 403);

    // 3. Past date rejected with 400
    const pastRes = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ date: '2020-01-01', reason: 'Past date' }),
    });
    assert.equal(pastRes.status, 400);

    // 4. Invalid date format rejected with 400
    const invalidDateRes = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ date: 'invalid-date', reason: 'Invalid format' }),
    });
    assert.equal(invalidDateRes.status, 400);

    // 5. Valid doctor leave request submission
    const submitRes = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ date: futureDate, reason: 'Annual Medical Summit' }),
    });
    assert.equal(submitRes.status, 201);
    const createdReq = await submitRes.json();
    assert.equal(createdReq.status, 'REQUESTED');
    assert.equal(createdReq.date, futureDate);
    assert.equal(createdReq.reason, 'Annual Medical Summit');
    assert.equal(createdReq.doctorId, fixtures.doctor.id);

    // 6. Duplicate pending request on same date rejected with 409
    const dupRes = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ date: futureDate, reason: 'Another reason' }),
    });
    assert.equal(dupRes.status, 409);

    // 7. Doctor queries own leave requests
    const listRes = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });
    assert.equal(listRes.status, 200);
    const list = await listRes.json();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, createdReq.id);
  });

  it('guarantees REQUESTED leave does NOT block slots or cancel appointments prior to approval', async () => {
    const targetDate = getFutureClinicDateStr(1, 14); // Future Monday
    const slots = getDoctorScheduleSlots(fixtures.doctor, targetDate);
    const slotA = slots[0];

    // Book appointment on target date
    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slotA,
        slotEnd: new Date(slotA.getTime() + 30 * 60000),
        status: 'BOOKED',
      },
    });

    // Doctor submits leave request (REQUESTED status)
    await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ date: targetDate, reason: 'Personal leave' }),
    });

    // Verify operational DoctorLeave is NOT created
    const leaveDb = await prisma.doctorLeave.findUnique({
      where: { doctorId_date: { doctorId: fixtures.doctor.id, date: targetDate } },
    });
    assert.equal(leaveDb, null);

    // Verify slots are still available
    const slotsRes = await fetch(`${baseUrl}/doctors/${fixtures.doctor.id}/slots?date=${targetDate}`).then((r) => r.json());
    assert.equal(slotsRes.available, true);

    // Verify existing appointment remains in BOOKED status
    const apptDb = await prisma.appointment.findUnique({ where: { id: appt.id } });
    assert.equal(apptDb.status, 'BOOKED');
  });

  it('executes approval workflow: REQUESTED -> APPROVED creates operational DoctorLeave, resolves conflicts, and blocks future transitions', async () => {
    const targetDate = getFutureClinicDateStr(1, 14); // Future Monday
    const slots = getDoctorScheduleSlots(fixtures.doctor, targetDate);
    const slotA = slots[0];

    // Book appointment on target date
    const bookedAppt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slotA,
        slotEnd: new Date(slotA.getTime() + 30 * 60000),
        status: 'BOOKED',
      },
    });

    // Doctor submits request
    const reqRes = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ date: targetDate, reason: 'Research Symposium' }),
    });
    const reqData = await reqRes.json();

    // Admin views leave requests
    const adminListRes = await fetch(`${baseUrl}/admin/leave-requests`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(adminListRes.status, 200);
    const adminList = await adminListRes.json();
    assert.ok(adminList.some((r) => r.id === reqData.id));

    // Admin approves request
    const approveRes = await fetch(`${baseUrl}/admin/leave-requests/${reqData.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(approveRes.status, 200);
    const approveData = await approveRes.json();
    assert.equal(approveData.success, true);
    assert.equal(approveData.request.status, 'APPROVED');
    assert.ok(approveData.request.reviewedAt);

    // Verify exactly ONE operational DoctorLeave was created
    const leaveDb = await prisma.doctorLeave.findMany({
      where: { doctorId: fixtures.doctor.id, date: targetDate },
    });
    assert.equal(leaveDb.length, 1);
    assert.equal(leaveDb[0].reason, 'Research Symposium');

    // Verify conflicting booked appointment became CANCELLED_BY_LEAVE
    const updatedBooked = await prisma.appointment.findUnique({ where: { id: bookedAppt.id } });
    assert.equal(updatedBooked.status, 'CANCELLED_BY_LEAVE');

    // Verify email notification logged
    const emailLogs = await prisma.emailLog.findMany({
      where: { appointmentId: bookedAppt.id, type: 'LEAVE_CANCELLATION' },
    });
    assert.equal(emailLogs.length, 1);

    // Verify slots are now blocked on that date
    const slotsRes = await fetch(`${baseUrl}/doctors/${fixtures.doctor.id}/slots?date=${targetDate}`).then((r) => r.json());
    assert.equal(slotsRes.available, false);
    assert.equal(slotsRes.reason, 'Doctor on leave');

    // State machine attack: Attempt to re-approve an already APPROVED request
    const reApproveRes = await fetch(`${baseUrl}/admin/leave-requests/${reqData.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(reApproveRes.status, 400);

    // State machine attack: Attempt to reject an already APPROVED request
    const rejectOnApproved = await fetch(`${baseUrl}/admin/leave-requests/${reqData.id}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(rejectOnApproved.status, 400);
  });

  it('executes rejection workflow: REQUESTED -> REJECTED does NOT create leave or affect appointments', async () => {
    const targetDate = getFutureClinicDateStr(1, 14); // Future Monday
    const slots = getDoctorScheduleSlots(fixtures.doctor, targetDate);
    const slotA = slots[0];

    // Book appointment on target date
    const bookedAppt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slotA,
        slotEnd: new Date(slotA.getTime() + 30 * 60000),
        status: 'BOOKED',
      },
    });

    // Doctor submits request
    const reqRes = await fetch(`${baseUrl}/doctors/me/leave-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({ date: targetDate, reason: 'Short vacation' }),
    });
    const reqData = await reqRes.json();

    // Admin rejects request
    const rejectRes = await fetch(`${baseUrl}/admin/leave-requests/${reqData.id}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(rejectRes.status, 200);
    const rejectData = await rejectRes.json();
    assert.equal(rejectData.success, true);
    assert.equal(rejectData.request.status, 'REJECTED');

    // Verify operational DoctorLeave is NOT created
    const leaveDb = await prisma.doctorLeave.findUnique({
      where: { doctorId_date: { doctorId: fixtures.doctor.id, date: targetDate } },
    });
    assert.equal(leaveDb, null);

    // Verify appointment remains BOOKED
    const apptDb = await prisma.appointment.findUnique({ where: { id: bookedAppt.id } });
    assert.equal(apptDb.status, 'BOOKED');

    // Verify slots remain available
    const slotsRes = await fetch(`${baseUrl}/doctors/${fixtures.doctor.id}/slots?date=${targetDate}`).then((r) => r.json());
    assert.equal(slotsRes.available, true);

    // State machine attack: Attempt to re-reject a REJECTED request
    const reRejectRes = await fetch(`${baseUrl}/admin/leave-requests/${reqData.id}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(reRejectRes.status, 400);

    // State machine attack: Attempt to approve a REJECTED request
    const approveOnRejected = await fetch(`${baseUrl}/admin/leave-requests/${reqData.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(approveOnRejected.status, 400);
  });
});
