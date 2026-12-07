import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, getTestFixtures, resetDatabase, getFutureClinicDateStr } from './helpers.js';
import prisma from '../src/utils/db.js';
import {
  createNotificationOnce,
  NotificationType,
  getNotificationsForUser,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
} from '../src/services/notifications.js';
import { getDoctorScheduleSlots } from '../src/routes/doctors.js';
import { sendDueMedicationReminders } from '../src/jobs/reminders.js';

describe('Phase 3: Production Notification & Event System', () => {
  let testEnv;
  let fixtures;

  before(async () => {
    testEnv = await startTestServer();
    fixtures = await getTestFixtures();
  });

  after(async () => {
    if (testEnv) await testEnv.close();
  });

  beforeEach(async () => {
    await resetDatabase();
  });

  it('1. Service: createNotificationOnce creates valid notification and enforces valid types', async () => {
    const notif = await createNotificationOnce({
      recipientId: fixtures.patient1.id,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: 'Appointment Booked',
      message: 'Your appointment is booked successfully.',
      relatedEntityId: 'appt-123',
      relatedEntityType: 'APPOINTMENT',
      actionUrl: '/patient/appointments',
      idempotencyKey: `booking:appt-123:${fixtures.patient1.id}`,
    });

    assert.ok(notif.id);
    assert.equal(notif.recipientId, fixtures.patient1.id);
    assert.equal(notif.type, NotificationType.APPOINTMENT_BOOKED);
    assert.equal(notif.isRead, false);
    assert.equal(notif.readAt, null);
    assert.equal(notif.actionUrl, '/patient/appointments');

    // Invalid type rejection
    await assert.rejects(
      createNotificationOnce({
        recipientId: fixtures.patient1.id,
        type: 'INVALID_UNKNOWN_EVENT',
        title: 'Bad event',
        message: 'Invalid',
      }),
      /Invalid notification type/
    );
  });

  it('2. Service: Idempotency protection prevents duplicate notifications on repeated events', async () => {
    const key = `unique-event-${Date.now()}`;

    const first = await createNotificationOnce({
      recipientId: fixtures.patient1.id,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: 'First Booking Event',
      message: 'Initial event message',
      idempotencyKey: key,
    });

    const second = await createNotificationOnce({
      recipientId: fixtures.patient1.id,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: 'Second Duplicate Event',
      message: 'Duplicate event message',
      idempotencyKey: key,
    });

    assert.equal(first.id, second.id);
    const count = await prisma.notification.count({ where: { idempotencyKey: key } });
    assert.equal(count, 1, 'Only exactly 1 notification row must exist');
  });

  it('3. API: Unauthenticated access to /api/notifications returns 401', async () => {
    const res = await fetch(`${testEnv.baseUrl}/notifications`);
    assert.equal(res.status, 401);

    const unreadRes = await fetch(`${testEnv.baseUrl}/notifications/unread-count`);
    assert.equal(unreadRes.status, 401);
  });

  it('4. API: Patient retrieves own notifications with pagination and sanitization', async () => {
    // Seed 3 notifications for patient1 and 1 for patient2
    await createNotificationOnce({
      recipientId: fixtures.patient1.id,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: 'Notif 1',
      message: 'Message 1',
    });
    await createNotificationOnce({
      recipientId: fixtures.patient1.id,
      type: NotificationType.CONSULTATION_COMPLETED,
      title: 'Notif 2',
      message: 'Message 2',
    });
    await createNotificationOnce({
      recipientId: fixtures.patient2.id,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: 'Patient 2 Notif',
      message: 'Private to Patient 2',
    });

    const res = await fetch(`${testEnv.baseUrl}/notifications?limit=10`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.total, 2);
    assert.equal(data.unreadCount, 2);
    assert.equal(data.notifications.length, 2);
    // Verify cross-user isolation: patient1 cannot see patient2's notifications
    const titles = data.notifications.map((n) => n.title);
    assert.ok(titles.includes('Notif 1'));
    assert.ok(titles.includes('Notif 2'));
    assert.ok(!titles.includes('Patient 2 Notif'));
  });

  it('5. Security: Patient cannot mark another user notification as read (403)', async () => {
    const p2Notif = await createNotificationOnce({
      recipientId: fixtures.patient2.id,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: 'Patient 2 Private',
      message: 'Secret',
    });

    // Patient 1 attempts to mark Patient 2's notification as read
    const res = await fetch(`${testEnv.baseUrl}/notifications/${p2Notif.id}/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });

    assert.equal(res.status, 403);
  });

  it('6. API: Unread count endpoint accurately reflects unread status', async () => {
    await createNotificationOnce({
      recipientId: fixtures.doctor.user.id,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: 'Doc Notif 1',
      message: 'Msg',
    });
    await createNotificationOnce({
      recipientId: fixtures.doctor.user.id,
      type: NotificationType.LEAVE_APPROVED,
      title: 'Doc Notif 2',
      message: 'Msg',
    });

    const res = await fetch(`${testEnv.baseUrl}/notifications/unread-count`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.unreadCount, 2);
  });

  it('7. API: Single notification mark as read updates isRead and readAt', async () => {
    const notif = await createNotificationOnce({
      recipientId: fixtures.patient1.id,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: 'Test Mark Read',
      message: 'Msg',
    });

    const res = await fetch(`${testEnv.baseUrl}/notifications/${notif.id}/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(res.status, 200);
    const updated = await res.json();

    assert.equal(updated.isRead, true);
    assert.ok(updated.readAt);

    // Verify unread count decreases to 0
    const unread = await getUnreadCount(fixtures.patient1.id);
    assert.equal(unread, 0);
  });

  it('8. API: Bulk mark-all-read updates all unread items for calling user only', async () => {
    await createNotificationOnce({
      recipientId: fixtures.patient1.id,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: 'P1 - 1',
      message: 'Msg',
    });
    await createNotificationOnce({
      recipientId: fixtures.patient1.id,
      type: NotificationType.PRESCRIPTION_ISSUED,
      title: 'P1 - 2',
      message: 'Msg',
    });
    await createNotificationOnce({
      recipientId: fixtures.patient2.id,
      type: NotificationType.APPOINTMENT_BOOKED,
      title: 'P2 - 1',
      message: 'Msg',
    });

    const res = await fetch(`${testEnv.baseUrl}/notifications/read-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.updatedCount, 2);

    assert.equal(await getUnreadCount(fixtures.patient1.id), 0);
    assert.equal(await getUnreadCount(fixtures.patient2.id), 1, "Patient 2's unread count must remain untouched");
  });

  it('9. Business Event: Appointment Booking creates notifications for Patient & Doctor', async () => {
    const mondaySlots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(1, 7));
    const slotA = mondaySlots[0];

    // 1. Hold slot
    const holdRes = await fetch(`${testEnv.baseUrl}/appointments/hold`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({
        doctorId: fixtures.doctor.id,
        slotStart: slotA.toISOString(),
      }),
    });
    assert.equal(holdRes.status, 201);
    const hold = await holdRes.json();

    // 2. Confirm booking
    const confirmRes = await fetch(`${testEnv.baseUrl}/appointments/${hold.appointmentId}/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({
        symptomText: 'Persistent fever and cough for 3 days',
      }),
    });
    assert.equal(confirmRes.status, 200);

    // Verify Patient notification
    const p1Notifs = await getNotificationsForUser({ userId: fixtures.patient1.id });
    const p1BookingNotif = p1Notifs.notifications.find((n) => n.type === NotificationType.APPOINTMENT_BOOKED);
    assert.ok(p1BookingNotif, 'Patient must receive APPOINTMENT_BOOKED notification');
    assert.equal(p1BookingNotif.relatedEntityId, hold.appointmentId);
    assert.equal(p1BookingNotif.actionUrl, '/patient/appointments');

    // Verify Doctor notification
    const docNotifs = await getNotificationsForUser({ userId: fixtures.doctor.user.id });
    const docBookingNotif = docNotifs.notifications.find((n) => n.type === NotificationType.APPOINTMENT_BOOKED);
    assert.ok(docBookingNotif, 'Doctor must receive APPOINTMENT_BOOKED notification');
    assert.equal(docBookingNotif.relatedEntityId, hold.appointmentId);
    assert.equal(docBookingNotif.actionUrl, `/doctor/appointments/${hold.appointmentId}`);
  });

  it('10. Business Event: Rescheduling appointment creates notifications for Patient & Doctor', async () => {
    const mondaySlots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(1, 7));
    const slotA = mondaySlots[0];
    const slotB = mondaySlots[1];

    // Create booked appointment
    const appt = await prisma.appointment.create({
      data: {
        patientId: fixtures.patient1.id,
        doctorId: fixtures.doctor.id,
        slotStart: slotA,
        slotEnd: new Date(slotA.getTime() + 30 * 60 * 1000),
        status: 'BOOKED',
        symptomText: 'Headache',
      },
    });

    const res = await fetch(`${testEnv.baseUrl}/appointments/${appt.id}/reschedule`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fixtures.patient1.token}`,
      },
      body: JSON.stringify({
        newSlotStart: slotB.toISOString(),
      }),
    });
    assert.equal(res.status, 200);

    // Verify Patient & Doctor reschedule notification
    const p1Notifs = await getNotificationsForUser({ userId: fixtures.patient1.id });
    const p1Reschedule = p1Notifs.notifications.find((n) => n.type === NotificationType.APPOINTMENT_RESCHEDULED);
    assert.ok(p1Reschedule, 'Patient must receive APPOINTMENT_RESCHEDULED notification');

    const docNotifs = await getNotificationsForUser({ userId: fixtures.doctor.user.id });
    const docReschedule = docNotifs.notifications.find((n) => n.type === NotificationType.APPOINTMENT_RESCHEDULED);
    assert.ok(docReschedule, 'Doctor must receive APPOINTMENT_RESCHEDULED notification');
  });

  it('11. Business Event: Cancellation creates notifications for Patient & Doctor', async () => {
    const start = new Date('2026-09-07T09:00:00.000Z');
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    const appt = await prisma.appointment.create({
      data: {
        patientId: fixtures.patient1.id,
        doctorId: fixtures.doctor.id,
        slotStart: start,
        slotEnd: end,
        status: 'BOOKED',
        symptomText: 'Mild back pain',
      },
    });

    const res = await fetch(`${testEnv.baseUrl}/appointments/${appt.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(res.status, 200);

    const p1Notifs = await getNotificationsForUser({ userId: fixtures.patient1.id });
    const p1Cancel = p1Notifs.notifications.find((n) => n.type === NotificationType.APPOINTMENT_CANCELLED);
    assert.ok(p1Cancel, 'Patient must receive APPOINTMENT_CANCELLED notification');

    const docNotifs = await getNotificationsForUser({ userId: fixtures.doctor.user.id });
    const docCancel = docNotifs.notifications.find((n) => n.type === NotificationType.APPOINTMENT_CANCELLED);
    assert.ok(docCancel, 'Doctor must receive APPOINTMENT_CANCELLED notification');
  });

  it('12. Business Event: Doctor Leave Request creates notifications for Admin & Doctor', async () => {
    const futureDate = getFutureClinicDateStr(1, 14);
    const res = await fetch(`${testEnv.baseUrl}/doctors/me/leave-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fixtures.doctor.token}`,
      },
      body: JSON.stringify({
        date: futureDate,
        reason: 'Attending cardiology conference',
      }),
    });
    assert.equal(res.status, 201);
    const leaveReq = await res.json();

    // Verify Admin notification
    const adminNotifs = await getNotificationsForUser({ userId: fixtures.admin.id });
    const adminNotif = adminNotifs.notifications.find((n) => n.type === NotificationType.LEAVE_REQUESTED);
    assert.ok(adminNotif, 'Admin must receive LEAVE_REQUESTED notification');
    assert.equal(adminNotif.relatedEntityId, leaveReq.id);
    assert.equal(adminNotif.actionUrl, '/admin');

    // Verify Doctor notification
    const docNotifs = await getNotificationsForUser({ userId: fixtures.doctor.user.id });
    const docNotif = docNotifs.notifications.find((n) => n.type === NotificationType.LEAVE_REQUESTED);
    assert.ok(docNotif, 'Doctor must receive confirmation notification for leave submission');
  });

  it('13. Business Event: Leave Approval notifies Doctor and affected Patients with CANCELLED_BY_LEAVE', async () => {
    // 1. Create a booked appointment on 2026-09-15
    const start = new Date('2026-09-15T09:00:00.000Z');
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    const appt = await prisma.appointment.create({
      data: {
        patientId: fixtures.patient1.id,
        doctorId: fixtures.doctor.id,
        slotStart: start,
        slotEnd: end,
        status: 'BOOKED',
        symptomText: 'Seasonal allergies',
      },
    });

    // 2. Doctor requests leave
    const leaveReq = await prisma.doctorLeaveRequest.create({
      data: {
        doctorId: fixtures.doctor.id,
        date: '2026-09-15',
        reason: 'Personal leave',
        status: 'REQUESTED',
      },
    });

    // 3. Admin approves leave
    const approveRes = await fetch(`${testEnv.baseUrl}/admin/leave-requests/${leaveReq.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(approveRes.status, 200);

    // Verify Doctor receives LEAVE_APPROVED notification
    const docNotifs = await getNotificationsForUser({ userId: fixtures.doctor.user.id });
    const docApprove = docNotifs.notifications.find((n) => n.type === NotificationType.LEAVE_APPROVED);
    assert.ok(docApprove, 'Doctor must receive LEAVE_APPROVED notification');

    // Verify Patient receives APPOINTMENT_CANCELLED_BY_LEAVE notification
    const p1Notifs = await getNotificationsForUser({ userId: fixtures.patient1.id });
    const p1LeaveCancel = p1Notifs.notifications.find((n) => n.type === NotificationType.APPOINTMENT_CANCELLED_BY_LEAVE);
    assert.ok(p1LeaveCancel, 'Patient must receive APPOINTMENT_CANCELLED_BY_LEAVE notification');
    assert.equal(p1LeaveCancel.relatedEntityId, appt.id);
  });

  it('14. Business Event: Leave Rejection notifies Doctor with LEAVE_REJECTED', async () => {
    const leaveReq = await prisma.doctorLeaveRequest.create({
      data: {
        doctorId: fixtures.doctor.id,
        date: '2026-09-20',
        reason: 'Short vacation',
        status: 'REQUESTED',
      },
    });

    const rejectRes = await fetch(`${testEnv.baseUrl}/admin/leave-requests/${leaveReq.id}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(rejectRes.status, 200);

    const docNotifs = await getNotificationsForUser({ userId: fixtures.doctor.user.id });
    const docReject = docNotifs.notifications.find((n) => n.type === NotificationType.LEAVE_REJECTED);
    assert.ok(docReject, 'Doctor must receive LEAVE_REJECTED notification');
  });

  it('15. Business Event: Consultation completion with prescriptions emits CONSULTATION_COMPLETED and PRESCRIPTION_ISSUED', async () => {
    const start = new Date('2026-09-07T09:00:00.000Z');
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    const appt = await prisma.appointment.create({
      data: {
        patientId: fixtures.patient1.id,
        doctorId: fixtures.doctor.id,
        slotStart: start,
        slotEnd: end,
        status: 'BOOKED',
        symptomText: 'Bacterial pharyngitis',
      },
    });

    const completeRes = await fetch(`${testEnv.baseUrl}/appointments/${appt.id}/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fixtures.doctor.token}`,
      },
      body: JSON.stringify({
        clinicalNotes: 'Patient presents with exudative tonsillitis. Prescribed Amoxicillin.',
        prescription: [
          { drug: 'Amoxicillin 500mg', dose: '1 capsule', frequency: 'TID', days: 7 },
        ],
      }),
    });
    assert.equal(completeRes.status, 200);

    const p1Notifs = await getNotificationsForUser({ userId: fixtures.patient1.id });
    const consultNotif = p1Notifs.notifications.find((n) => n.type === NotificationType.CONSULTATION_COMPLETED);
    assert.ok(consultNotif, 'Patient must receive CONSULTATION_COMPLETED notification');
    assert.equal(consultNotif.actionUrl, '/patient/medical-history');

    const rxNotif = p1Notifs.notifications.find((n) => n.type === NotificationType.PRESCRIPTION_ISSUED);
    assert.ok(rxNotif, 'Patient must receive PRESCRIPTION_ISSUED notification');
    assert.equal(rxNotif.actionUrl, '/patient/medications');
  });

  it('16. Business Event: Medication Reminder cron creates in-app MEDICATION_REMINDER notification', async () => {
    const appt = await prisma.appointment.create({
      data: {
        patientId: fixtures.patient1.id,
        doctorId: fixtures.doctor.id,
        slotStart: new Date('2026-09-01T09:00:00.000Z'),
        slotEnd: new Date('2026-09-01T09:30:00.000Z'),
        status: 'COMPLETED',
      },
    });

    const reminder = await prisma.medicationReminder.create({
      data: {
        appointmentId: appt.id,
        drugName: 'Atorvastatin 20mg',
        dose: '1 tablet',
        scheduledAt: new Date(Date.now() - 60000), // 1 minute ago
        sent: false,
      },
    });

    await sendDueMedicationReminders();

    const p1Notifs = await getNotificationsForUser({ userId: fixtures.patient1.id });
    const medNotif = p1Notifs.notifications.find((n) => n.type === NotificationType.MEDICATION_REMINDER);
    assert.ok(medNotif, 'Patient must receive in-app MEDICATION_REMINDER notification');
    assert.equal(medNotif.relatedEntityId, reminder.id);
  });
});
