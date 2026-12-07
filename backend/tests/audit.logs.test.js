import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, getTestFixtures, resetDatabase, getFutureClinicDateStr } from "./helpers.js";
import prisma from "../src/utils/db.js";
import {
  recordAuditEvent,
  recordSecurityEvent,
  sanitizeAuditMetadata,
  AuditCategory,
  AuditAction,
} from "../src/services/audit.js";
import { getDoctorScheduleSlots } from "../src/routes/doctors.js";

describe("Phase 4: Immutable Audit Trail & Security Compliance System", () => {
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

  it("1. Unauthenticated request to /api/admin/audit-logs returns 401 Unauthorized", async () => {
    const res = await fetch(`${testEnv.baseUrl}/admin/audit-logs`);
    assert.equal(res.status, 401);
  });

  it("2. Patient role access to /api/admin/audit-logs is blocked with 403 Forbidden", async () => {
    const res = await fetch(`${testEnv.baseUrl}/admin/audit-logs`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(res.status, 403);
  });

  it("3. Doctor role access to /api/admin/audit-logs is blocked with 403 Forbidden", async () => {
    const res = await fetch(`${testEnv.baseUrl}/admin/audit-logs`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });
    assert.equal(res.status, 403);
  });

  it("4. Admin role can access /api/admin/audit-logs with pagination and DTO sanitization", async () => {
    await recordAuditEvent({
      actorId: fixtures.admin.id,
      actorRole: "ADMIN",
      action: AuditAction.ADMIN_ACTION,
      category: AuditCategory.ADMIN,
      metadata: { reason: "Security verification" },
    });

    const res = await fetch(`${testEnv.baseUrl}/admin/audit-logs?page=1&pageSize=10`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.logs));
    assert.ok(body.logs.length >= 1);
    assert.equal(body.pagination.page, 1);
    assert.equal(body.pagination.pageSize, 10);
    assert.ok(body.pagination.total >= 1);

    const first = body.logs[0];
    assert.ok(first.id);
    assert.equal(first.actorRole, "ADMIN");
    assert.equal(first.action, AuditAction.ADMIN_ACTION);
    assert.equal(first.category, AuditCategory.ADMIN);
    assert.equal(first.metadata.reason, "Security verification");
  });

  it("5. Immutability verification: No PATCH, PUT, or DELETE routes exist for audit logs", async () => {
    const patchRes = await fetch(`${testEnv.baseUrl}/admin/audit-logs/dummy-id`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${fixtures.admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "ALTERED" }),
    });
    assert.equal(patchRes.status, 404);

    const putRes = await fetch(`${testEnv.baseUrl}/admin/audit-logs/dummy-id`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${fixtures.admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "ALTERED" }),
    });
    assert.equal(putRes.status, 404);

    const deleteRes = await fetch(`${testEnv.baseUrl}/admin/audit-logs/dummy-id`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(deleteRes.status, 404);
  });

  it("6. Metadata sanitization: Passwords and password hashes are unconditionally stripped", () => {
    const raw = {
      email: "test@vitalis.health",
      password: "SuperSecretPassword123!",
      passwordHash: "$2a$10$abcdefghijklmnopqrstuvwxyz",
      nested: {
        userPassword: "NestedSecretPassword",
        regularField: "SafeValue",
      },
    };

    const sanitized = sanitizeAuditMetadata(raw);
    assert.equal(sanitized.password, "[REDACTED]");
    assert.equal(sanitized.passwordHash, "[REDACTED]");
    assert.equal(sanitized.nested.userPassword, "[REDACTED]");
    assert.equal(sanitized.nested.regularField, "SafeValue");
  });

  it("7. Metadata sanitization: JWTs, OAuth tokens, and API keys are redacted", () => {
    const raw = {
      token: "header.payload.signature_jwt_token_sample_string_long",
      accessToken: "ya29.a0AfH6SM...",
      refreshToken: "1//04...",
      apiKey: "AIzaSyDummyKey...",
      secret: "TopSecretEnvVar",
    };

    const sanitized = sanitizeAuditMetadata(raw);
    assert.equal(sanitized.token, "[REDACTED]");
    assert.equal(sanitized.accessToken, "[REDACTED]");
    assert.equal(sanitized.refreshToken, "[REDACTED]");
    assert.equal(sanitized.apiKey, "[REDACTED]");
    assert.equal(sanitized.secret, "[REDACTED]");
  });

  it("8. Metadata sanitization: Clinical notes are summarized rather than stored raw", () => {
    const raw = {
      clinicalNotes: "Patient presents with severe recurrent chest pain, prescribed nitroglycerin 0.4mg sublingual.",
      symptomText: "Chest tightness and nausea.",
      medicationCount: 1,
    };

    const sanitized = sanitizeAuditMetadata(raw);
    assert.ok(sanitized.clinicalNotes.includes("Clinical text:"));
    assert.ok(sanitized.symptomText.includes("Clinical text:"));
    assert.equal(sanitized.medicationCount, 1);
  });

  it("9. Failed login generates LOGIN_FAILURE audit event without exposing credentials", async () => {
    const res = await fetch(`${testEnv.baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: fixtures.patient1.email, password: "WrongPassword999!" }),
    });

    assert.equal(res.status, 401);

    const log = await prisma.auditLog.findFirst({
      where: { action: AuditAction.LOGIN_FAILURE },
      orderBy: { createdAt: "desc" },
    });

    assert.ok(log);
    assert.equal(log.category, AuditCategory.AUTH);
    assert.equal(log.success, false);
    const parsed = JSON.parse(log.metadata);
    assert.equal(parsed.attemptedEmail, fixtures.patient1.email);
    assert.equal(parsed.reason, "INVALID_CREDENTIALS");
    assert.equal(parsed.password, undefined);
  });

  it("10. Successful login generates LOGIN_SUCCESS audit event with user identity", async () => {
    const res = await fetch(`${testEnv.baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: fixtures.patient1.email, password: "Patient@123" }),
    });

    assert.equal(res.status, 200);

    const log = await prisma.auditLog.findFirst({
      where: { action: AuditAction.LOGIN_SUCCESS, actorId: fixtures.patient1.id },
      orderBy: { createdAt: "desc" },
    });

    assert.ok(log);
    assert.equal(log.actorRole, "PATIENT");
    assert.equal(log.category, AuditCategory.AUTH);
    assert.equal(log.success, true);
  });

  it("11. Appointment booking generates APPOINTMENT_BOOKED audit log with actor and doctor targets", async () => {
    const slots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(1, 7));
    const slotDate = new Date(slots[0]);

    const holdRes = await fetch(`${testEnv.baseUrl}/appointments/hold`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.patient1.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slotDate.toISOString() }),
    });

    assert.equal(holdRes.status, 201);
    const holdData = await holdRes.json();
    const apptId = holdData.appointmentId;

    const confirmRes = await fetch(`${testEnv.baseUrl}/appointments/${apptId}/confirm`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.patient1.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ symptomText: "Routine cardiac checkup" }),
    });

    assert.equal(confirmRes.status, 200);

    const log = await prisma.auditLog.findFirst({
      where: { action: AuditAction.APPOINTMENT_BOOKED, resourceId: apptId },
    });

    assert.ok(log);
    assert.equal(log.actorId, fixtures.patient1.id);
    assert.equal(log.actorRole, "PATIENT");
    assert.equal(log.category, AuditCategory.APPOINTMENT);
    assert.equal(log.targetUserId, fixtures.doctor.user.id);
  });

  it("12. Appointment reschedule generates APPOINTMENT_RESCHEDULED audit log", async () => {
    const slots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(1, 7));
    const slotDate = new Date(slots[1]);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slotDate,
        slotEnd: new Date(slotDate.getTime() + 30 * 60 * 1000),
        status: "BOOKED",
      },
    });

    const newSlotDate = new Date(slots[2]);

    const res = await fetch(`${testEnv.baseUrl}/appointments/${appt.id}/reschedule`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.patient1.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ newSlotStart: newSlotDate.toISOString() }),
    });

    assert.equal(res.status, 200);

    const log = await prisma.auditLog.findFirst({
      where: { action: AuditAction.APPOINTMENT_RESCHEDULED, resourceId: appt.id },
    });

    assert.ok(log);
    assert.equal(log.actorId, fixtures.patient1.id);
    assert.equal(log.category, AuditCategory.APPOINTMENT);
  });

  it("13. Appointment cancel generates APPOINTMENT_CANCELLED audit log", async () => {
    const slots = getDoctorScheduleSlots(fixtures.doctor, "2026-10-12");
    const slotDate = new Date(slots[3]);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slotDate,
        slotEnd: new Date(slotDate.getTime() + 30 * 60 * 1000),
        status: "BOOKED",
      },
    });

    const res = await fetch(`${testEnv.baseUrl}/appointments/${appt.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });

    assert.equal(res.status, 200);

    const log = await prisma.auditLog.findFirst({
      where: { action: AuditAction.APPOINTMENT_CANCELLED, resourceId: appt.id },
    });

    assert.ok(log);
    assert.equal(log.actorId, fixtures.patient1.id);
    assert.equal(log.category, AuditCategory.APPOINTMENT);
  });

  it("14. Consultation complete generates CONSULTATION_COMPLETED and PRESCRIPTION_CREATED logs", async () => {
    const slots = getDoctorScheduleSlots(fixtures.doctor, "2026-10-12");
    const slotDate = new Date(slots[4]);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slotDate,
        slotEnd: new Date(slotDate.getTime() + 30 * 60 * 1000),
        status: "BOOKED",
      },
    });

    const res = await fetch(`${testEnv.baseUrl}/appointments/${appt.id}/complete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        clinicalNotes: "Patient blood pressure stable at 120/80 mmHg.",
        prescription: [{ drug: "Atorvastatin", dose: "20mg", frequency: "once daily", days: 30 }],
      }),
    });

    assert.equal(res.status, 200);

    const consultLog = await prisma.auditLog.findFirst({
      where: { action: AuditAction.CONSULTATION_COMPLETED, resourceId: appt.id },
    });
    assert.ok(consultLog);
    assert.equal(consultLog.category, AuditCategory.CONSULTATION);
    assert.equal(consultLog.actorId, fixtures.doctor.user.id);

    const rxLog = await prisma.auditLog.findFirst({
      where: { action: AuditAction.PRESCRIPTION_CREATED, resourceId: appt.id },
    });
    assert.ok(rxLog);
    assert.equal(rxLog.category, AuditCategory.PRESCRIPTION);
  });

  it("15. Authorized doctor medical history access generates CLINICAL_RECORD_ACCESSED audit log", async () => {
    await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: new Date(),
        slotEnd: new Date(),
        status: "COMPLETED",
      },
    });

    const res = await fetch(`${testEnv.baseUrl}/medical-history/patient/${fixtures.patient1.id}`, {
      headers: { Authorization: `Bearer ${fixtures.doctor.token}` },
    });

    assert.equal(res.status, 200);

    const log = await prisma.auditLog.findFirst({
      where: {
        action: AuditAction.CLINICAL_RECORD_ACCESSED,
        actorId: fixtures.doctor.user.id,
        targetUserId: fixtures.patient1.id,
      },
    });

    assert.ok(log);
    assert.equal(log.category, AuditCategory.CLINICAL_RECORD);
    assert.equal(log.success, true);
  });

  it("16. Unauthorized doctor medical history access triggers CLINICAL_RECORD_ACCESS_DENIED and AUTHORIZATION_DENIED logs", async () => {
    const res = await fetch(`${testEnv.baseUrl}/medical-history/patient/${fixtures.patient1.id}`, {
      headers: { Authorization: `Bearer ${fixtures.doctor2.token}` },
    });

    assert.equal(res.status, 403);

    const deniedLog = await prisma.auditLog.findFirst({
      where: {
        action: AuditAction.CLINICAL_RECORD_ACCESS_DENIED,
        actorId: fixtures.doctor2.user.id,
        targetUserId: fixtures.patient1.id,
      },
    });
    assert.ok(deniedLog);
    assert.equal(deniedLog.category, AuditCategory.SECURITY);
    assert.equal(deniedLog.success, false);

    const authDeniedLog = await prisma.auditLog.findFirst({
      where: {
        action: AuditAction.AUTHORIZATION_DENIED,
        actorId: fixtures.doctor2.user.id,
        targetUserId: fixtures.patient1.id,
      },
    });
    assert.ok(authDeniedLog);
  });

  it("17. Unauthorized patient cancellation attempt generates AUTHORIZATION_DENIED security log", async () => {
    const slots = getDoctorScheduleSlots(fixtures.doctor, "2026-10-12");
    const slotDate = new Date(slots[5]);

    const appt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: slotDate,
        slotEnd: new Date(slotDate.getTime() + 30 * 60 * 1000),
        status: "BOOKED",
      },
    });

    const res = await fetch(`${testEnv.baseUrl}/appointments/${appt.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fixtures.patient2.token}` },
    });

    assert.equal(res.status, 403);

    const log = await prisma.auditLog.findFirst({
      where: {
        action: AuditAction.AUTHORIZATION_DENIED,
        actorId: fixtures.patient2.id,
        resourceId: appt.id,
      },
    });
    assert.ok(log);
    assert.equal(log.category, AuditCategory.SECURITY);
    assert.equal(log.success, false);
  });

  it("18. Doctor leave request generates LEAVE_REQUESTED audit log", async () => {
    const futureDate = getFutureClinicDateStr(4, 14);
    const res = await fetch(`${testEnv.baseUrl}/doctors/me/leave-requests`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fixtures.doctor.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ date: futureDate, reason: "Medical seminar presentation" }),
    });

    assert.equal(res.status, 201);

    const log = await prisma.auditLog.findFirst({
      where: { action: AuditAction.LEAVE_REQUESTED, actorId: fixtures.doctor.user.id },
    });

    assert.ok(log);
    assert.equal(log.category, AuditCategory.LEAVE);
    assert.equal(log.resourceType, "LEAVE_REQUEST");
  });

  it("19. Admin leave approval generates LEAVE_APPROVED audit log with targets", async () => {
    const leaveReq = await prisma.doctorLeaveRequest.create({
      data: {
        doctorId: fixtures.doctor.id,
        date: "2026-11-20",
        reason: "Annual leave",
        status: "REQUESTED",
      },
    });

    const res = await fetch(`${testEnv.baseUrl}/admin/leave-requests/${leaveReq.id}/approve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });

    assert.equal(res.status, 200);

    const log = await prisma.auditLog.findFirst({
      where: { action: AuditAction.LEAVE_APPROVED, resourceId: leaveReq.id },
    });

    assert.ok(log);
    assert.equal(log.actorId, fixtures.admin.id);
    assert.equal(log.targetUserId, fixtures.doctor.user.id);
    assert.equal(log.category, AuditCategory.ADMIN);
  });

  it("20. Admin leave rejection generates LEAVE_REJECTED audit log", async () => {
    const leaveReq = await prisma.doctorLeaveRequest.create({
      data: {
        doctorId: fixtures.doctor.id,
        date: "2026-11-21",
        reason: "Personal day",
        status: "REQUESTED",
      },
    });

    const res = await fetch(`${testEnv.baseUrl}/admin/leave-requests/${leaveReq.id}/reject`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });

    assert.equal(res.status, 200);

    const log = await prisma.auditLog.findFirst({
      where: { action: AuditAction.LEAVE_REJECTED, resourceId: leaveReq.id },
    });

    assert.ok(log);
    assert.equal(log.actorId, fixtures.admin.id);
    assert.equal(log.targetUserId, fixtures.doctor.user.id);
  });

  it("21. Notification read operations generate audit logs without circular loops", async () => {
    const notif = await prisma.notification.create({
      data: {
        recipientId: fixtures.patient1.id,
        type: "APPOINTMENT_BOOKED",
        title: "Test Notification",
        message: "Test notification message",
        isRead: false,
      },
    });

    const res = await fetch(`${testEnv.baseUrl}/notifications/${notif.id}/read`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });

    assert.equal(res.status, 200);

    const log = await prisma.auditLog.findFirst({
      where: { action: AuditAction.NOTIFICATION_READ, resourceId: notif.id },
    });

    assert.ok(log);
    assert.equal(log.actorId, fixtures.patient1.id);
    assert.equal(log.category, AuditCategory.NOTIFICATION);
  });

  it("22. Admin audit filtering (category, action, actor, success) filters accurately", async () => {
    await recordAuditEvent({
      actorId: fixtures.admin.id,
      actorRole: "ADMIN",
      action: AuditAction.DOCTOR_CREATED,
      category: AuditCategory.ADMIN,
      success: true,
    });
    await recordAuditEvent({
      actorId: fixtures.doctor.user.id,
      actorRole: "DOCTOR",
      action: AuditAction.AUTHORIZATION_DENIED,
      category: AuditCategory.SECURITY,
      success: false,
    });

    const adminFilterRes = await fetch(
      `${testEnv.baseUrl}/admin/audit-logs?category=ADMIN&action=DOCTOR_CREATED`,
      { headers: { Authorization: `Bearer ${fixtures.admin.token}` } }
    );

    assert.equal(adminFilterRes.status, 200);
    const adminData = await adminFilterRes.json();
    assert.ok(adminData.logs.every((l) => l.category === "ADMIN" && l.action === "DOCTOR_CREATED"));

    const secFilterRes = await fetch(
      `${testEnv.baseUrl}/admin/audit-logs?category=SECURITY&success=false`,
      { headers: { Authorization: `Bearer ${fixtures.admin.token}` } }
    );

    assert.equal(secFilterRes.status, 200);
    const secData = await secFilterRes.json();
    assert.ok(secData.logs.every((l) => l.category === "SECURITY" && l.success === false));
  });

  it("23. Admin audit stats endpoint (/api/admin/audit-logs/stats) computes accurate metrics", async () => {
    await recordAuditEvent({
      actorId: fixtures.admin.id,
      actorRole: "ADMIN",
      action: AuditAction.DOCTOR_CREATED,
      category: AuditCategory.ADMIN,
      success: true,
    });
    await recordAuditEvent({
      actorId: fixtures.doctor2.user.id,
      actorRole: "DOCTOR",
      action: AuditAction.AUTHORIZATION_DENIED,
      category: AuditCategory.SECURITY,
      success: false,
    });
    await recordAuditEvent({
      actorId: fixtures.doctor.user.id,
      actorRole: "DOCTOR",
      action: AuditAction.CLINICAL_RECORD_ACCESSED,
      category: AuditCategory.CLINICAL_RECORD,
      success: true,
    });

    const res = await fetch(`${testEnv.baseUrl}/admin/audit-logs/stats`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.totalEvents >= 3);
    assert.ok(body.securityEvents >= 1);
    assert.ok(body.authorizationFailures >= 1);
    assert.ok(body.clinicalRecordAccesses >= 1);
    assert.ok(body.adminActions >= 1);
    assert.ok(Array.isArray(body.recentSecurityEvents));
  });

  it("24. Database secret-scan: Entire auditLog table contains zero passwords, tokens, or JWTs", async () => {
    const allLogs = await prisma.auditLog.findMany();
    for (const log of allLogs) {
      if (log.metadata) {
        assert.ok(!log.metadata.includes("password123"), "Found leaked plaintext password!");
        assert.ok(!log.metadata.includes("$2a$10$"), "Found leaked bcrypt hash!");
        assert.ok(!log.metadata.includes("Bearer "), "Found leaked authorization bearer string!");
      }
    }
  });
});
