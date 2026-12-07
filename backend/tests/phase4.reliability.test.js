import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import prisma from "../src/utils/db.js";
import {
  startTestServer,
  getTestFixtures,
  resetDatabase,
  getFutureClinicDateStr,
} from "./helpers.js";
import { getDoctorScheduleSlots } from "../src/routes/doctors.js";
import {
  buildOAuthCredentials,
  handleOAuthCallback,
  createCalendarEventDetailed,
  updateCalendarEventDetailed,
  setCalendarClientMock,
} from "../src/services/calendar.js";
import {
  sendEmailDetailed,
  retryFailedEmails,
  setEmailTransportMock,
} from "../src/services/email.js";
import {
  recordAuthEvent,
  recordSecurityEvent,
  AuditAction,
  AuditCategory,
} from "../src/services/audit.js";
import { classifyAppointmentTemporal } from "../src/utils/appointmentClassification.js";
import { formatDoctorDisplayName } from "../src/utils/formatters.js";

import * as frontendApi from "../../frontend/src/api.js";
import {
  classifyAppointmentTemporal as frontendClassifyAppointmentTemporal,
  splitBookedAppointments,
  formatIntegrationSummary,
  getHoldRemainingSeconds,
  formatHoldCountdown,
} from "../../frontend/src/utils/clinicalHelpers.js";
import { formatDoctorName } from "../../frontend/src/utils/formatters.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function makeFakeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.signature`;
}

describe("Phase 4: Authentication, Calendar, Integrations, Classification, Audit & Retry Tests", () => {
  let testEnv;
  let fixtures;

  before(async () => {
    testEnv = await startTestServer();
    fixtures = await getTestFixtures();
  });

  after(async () => {
    setCalendarClientMock(null);
    setEmailTransportMock(null);
    if (testEnv) await testEnv.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase();
    setCalendarClientMock(null);
    setEmailTransportMock(null);
  });

  it("1. Authentication: handles expired/malformed sessions, 401 expiry, stale-session race, and preserves 403/network/5xx", async () => {
    const origLocal = globalThis.localStorage;
    const origSession = globalThis.sessionStorage;
    const origFetch = globalThis.fetch;

    globalThis.localStorage = makeMemoryStorage();
    globalThis.sessionStorage = makeMemoryStorage();
    frontendApi.setSessionExpiredHandler(null);
    frontendApi.clearSessionExpiredMessage();

    try {
      // Malformed user JSON safely clears session
      globalThis.localStorage.setItem("token", makeFakeJwt({ id: "u1", role: "PATIENT", exp: Math.floor(Date.now() / 1000) + 3600 }));
      globalThis.localStorage.setItem("user", "{bad-json");
      assert.equal(frontendApi.getUser(), null);
      assert.equal(globalThis.localStorage.getItem("token"), null);

      // Expired JWT is rejected by getValidSession
      const expiredToken = makeFakeJwt({ id: "u1", role: "PATIENT", exp: Math.floor(Date.now() / 1000) - 60 });
      frontendApi.saveSession(expiredToken, { id: "u1", role: "PATIENT", name: "Alice" });
      const expiredSession = frontendApi.getValidSession();
      assert.equal(expiredSession.valid, false);
      assert.equal(expiredSession.expired, true);
      assert.equal(globalThis.localStorage.getItem("token"), null);

      // Active session receiving 401 clears session and invokes expired handler once
      const expiredNotices = [];
      const unregister = frontendApi.setSessionExpiredHandler((msg) => expiredNotices.push(msg));
      const validToken1 = makeFakeJwt({ id: "u1", role: "PATIENT", exp: Math.floor(Date.now() / 1000) + 3600 });
      frontendApi.saveSession(validToken1, { id: "u1", role: "PATIENT", name: "Alice" });

      globalThis.fetch = async () => ({
        ok: false,
        status: 401,
        json: async () => ({ error: "Invalid or expired token" }),
      });

      await assert.rejects(
        () => frontendApi.api("/appointments/patient/mine"),
        (err) => err.status === 401 && err.isSessionExpired === true && err.message === frontendApi.SESSION_EXPIRED_MESSAGE
      );
      assert.equal(expiredNotices.length, 1);
      assert.equal(expiredNotices[0], "Your session has expired. Please log in again.");
      assert.equal(globalThis.localStorage.getItem("token"), null);

      // Wrong-password 401 on /auth/login preserves credential error without session-expired redirect
      expiredNotices.length = 0;
      globalThis.fetch = async () => ({
        ok: false,
        status: 401,
        json: async () => ({ error: "Invalid credentials" }),
      });
      await assert.rejects(
        () => frontendApi.api("/auth/login", { method: "POST", body: { email: "a@b.c", password: "wrong" } }),
        (err) => err.status === 401 && !err.isSessionExpired && err.message === "Invalid credentials"
      );
      assert.equal(expiredNotices.length, 0);

      // 403, network errors, and 503 Render cold starts preserve active session
      const activeToken = makeFakeJwt({ id: "u1", role: "PATIENT", exp: Math.floor(Date.now() / 1000) + 3600 });
      frontendApi.saveSession(activeToken, { id: "u1", role: "PATIENT", name: "Alice" });

      globalThis.fetch = async () => ({ ok: false, status: 403, json: async () => ({ error: "Forbidden" }) });
      await assert.rejects(() => frontendApi.api("/admin/analytics"), (err) => err.status === 403);
      assert.equal(globalThis.localStorage.getItem("token"), activeToken);

      globalThis.fetch = async () => { throw new Error("Failed to fetch"); };
      await assert.rejects(() => frontendApi.api("/appointments/patient/mine"), (err) => err.isNetworkError === true && err.status === 0);
      assert.equal(globalThis.localStorage.getItem("token"), activeToken);

      globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({ error: "Service Unavailable" }) });
      await assert.rejects(() => frontendApi.api("/appointments/patient/mine"), (err) => err.status === 503);
      assert.equal(globalThis.localStorage.getItem("token"), activeToken);
      assert.equal(expiredNotices.length, 0);

      // Stale 401 from an old session does not log out a newly established session
      let releaseOldRequest;
      const oldRequestGate = new Promise((resolve) => { releaseOldRequest = resolve; });
      globalThis.fetch = async () => {
        await oldRequestGate;
        return { ok: false, status: 401, json: async () => ({ error: "Invalid or expired token" }) };
      };
      const inFlightOldCall = frontendApi.api("/appointments/patient/mine");
      const newToken = makeFakeJwt({ id: "u2", role: "DOCTOR", exp: Math.floor(Date.now() / 1000) + 3600 });
      frontendApi.saveSession(newToken, { id: "u2", role: "DOCTOR", name: "Dr. Rao" });
      releaseOldRequest();
      await assert.rejects(() => inFlightOldCall, (err) => err.status === 401 && !err.isSessionExpired);
      assert.equal(globalThis.localStorage.getItem("token"), newToken);
      assert.equal(expiredNotices.length, 0);

      unregister();
    } finally {
      globalThis.localStorage = origLocal;
      globalThis.sessionStorage = origSession;
      globalThis.fetch = origFetch;
      frontendApi.setSessionExpiredHandler(null);
      frontendApi.clearSessionExpiredMessage();
    }
  });

  it("2. Google Calendar: uses refresh_token, preserves existing refresh token, handles revoked/disconnected states & Schedule OAuth endpoint", async () => {
    const creds = buildOAuthCredentials({
      accessToken: "acc-1",
      refreshToken: "ref-1",
      expiryDate: new Date("2030-01-01T00:00:00.000Z"),
    });
    assert.equal(creds.access_token, "acc-1");
    assert.equal(creds.refresh_token, "ref-1");
    assert.equal(creds.refreshToken, undefined);

    // Reauthorization omitting refresh_token preserves previous valid refreshToken
    setCalendarClientMock({
      exchangeCode: async (code) => {
        if (code === "first-consent") {
          return { access_token: "acc-initial", refresh_token: "valid-refresh-xyz", expiry_date: Date.now() + 3600000 };
        }
        return { access_token: "acc-reauth", expiry_date: Date.now() + 7200000 };
      },
    });
    await handleOAuthCallback("first-consent", fixtures.patient1.id);
    await handleOAuthCallback("reauth-no-refresh", fixtures.patient1.id);

    const savedToken = await prisma.googleToken.findUnique({ where: { userId: fixtures.patient1.id } });
    assert.equal(savedToken.accessToken, "acc-reauth");
    assert.equal(savedToken.refreshToken, "valid-refresh-xyz");

    // /api/calendar/status distinguishes expired token without refresh token
    await prisma.googleToken.update({
      where: { userId: fixtures.patient1.id },
      data: { refreshToken: "", expiryDate: new Date(Date.now() - 60000) },
    });
    const statusRes = await fetch(`${testEnv.baseUrl}/calendar/status`, {
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    const statusBody = await statusRes.json();
    assert.equal(statusBody.connected, false);
    assert.equal(statusBody.hasRefreshToken, false);

    // Disconnected user returns NOT_CONNECTED
    setCalendarClientMock(null);
    const notConn = await createCalendarEventDetailed(fixtures.patient2.id, {
      summary: "Test",
      description: "Test",
      start: new Date(),
      end: new Date(Date.now() + 1800000),
    });
    assert.equal(notConn.status, "NOT_CONNECTED");

    // Revoked credentials throw is caught as FAILED without crashing workflow
    setCalendarClientMock({
      createEvent: async () => {
        const err = new Error("invalid_grant: Token has been expired or revoked");
        err.status = 401;
        throw err;
      },
    });
    const revokedRes = await createCalendarEventDetailed(fixtures.patient1.id, {
      summary: "Test",
      description: "Test",
      start: new Date(),
      end: new Date(Date.now() + 1800000),
    });
    assert.equal(revokedRes.status, "FAILED");
    assert.equal(revokedRes.reason, "REVOKED_OR_EXPIRED_CREDENTIALS");

    // Verify Schedule.jsx calls /calendar/oauth/url rather than /calendar/auth-url
    const scheduleSource = fs.readFileSync(
      path.resolve(__dirname, "../../frontend/src/pages/doctor/Schedule.jsx"),
      "utf8"
    );
    assert.ok(scheduleSource.includes('api("/calendar/oauth/url")'));
    assert.ok(!scheduleSource.includes("/calendar/auth-url"));
  });

  it("3. Cross-doctor rescheduling & integration outcomes report truthful email/calendar status even on partial failure", async () => {
    const calendarCalls = [];
    setCalendarClientMock({
      isUserConnected: async (userId) => userId !== fixtures.patient2.id,
      createEvent: async (userId, details) => {
        const id = `evt_${calendarCalls.length + 1}_${userId.slice(0, 6)}`;
        calendarCalls.push({ op: "CREATE", userId, id, summary: details.summary });
        return id;
      },
      updateEvent: async (userId, eventId, details) => {
        calendarCalls.push({ op: "UPDATE", userId, eventId, summary: details.summary });
      },
      deleteEvent: async (userId, eventId) => {
        calendarCalls.push({ op: "DELETE", userId, eventId });
      },
    });

    // Email fails for doctor (queued for retry), succeeds for patient (accepted)
    setEmailTransportMock({
      sendMail: async (opts) => {
        if (opts.to === fixtures.doctor.user.email) {
          throw new Error("SMTP recipient temporarily deferred 451");
        }
        return { messageId: "smtp-accepted-1" };
      },
    });

    const slotsDoc1 = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(1, 7));
    const slotsDoc2 = getDoctorScheduleSlots(fixtures.doctor2, getFutureClinicDateStr(2, 7));

    // Confirm booking with patient2 (NOT connected to calendar) and doctor1 (connected)
    const holdRes = await fetch(`${testEnv.baseUrl}/appointments/hold`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slotsDoc1[0].toISOString() }),
    });
    assert.equal(holdRes.status, 201);
    const { appointmentId } = await holdRes.json();

    const confirmRes = await fetch(`${testEnv.baseUrl}/appointments/${appointmentId}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.patient2.token}` },
      body: JSON.stringify({ symptomText: "Mild seasonal allergies" }),
    });
    assert.equal(confirmRes.status, 200);
    const confirmBody = await confirmRes.json();

    assert.equal(confirmBody.status, "BOOKED");
    assert.equal(confirmBody.integrations.email.patient.status, "ACCEPTED");
    assert.equal(confirmBody.integrations.email.doctor.status, "QUEUED_FOR_RETRY");
    assert.equal(confirmBody.integrations.email.status, "PARTIAL");
    assert.equal(confirmBody.integrations.calendar.patient.status, "NOT_CONNECTED");
    assert.equal(confirmBody.integrations.calendar.doctor.status, "SYNCHRONIZED");
    assert.equal(confirmBody.integrations.calendar.status, "PARTIAL");

    const bookedRow = await prisma.appointment.findUnique({ where: { id: appointmentId } });
    const originalDoctorEventId = bookedRow.doctorCalendarEventId;
    assert.ok(originalDoctorEventId);

    // Connect patient2 for patient calendar update check on cross-doctor reschedule
    setCalendarClientMock({
      createEvent: async (userId, details) => {
        const id = `evt_new_${userId.slice(0, 6)}`;
        calendarCalls.push({ op: "CREATE", userId, id, summary: details.summary });
        return id;
      },
      updateEvent: async (userId, eventId, details) => {
        calendarCalls.push({ op: "UPDATE", userId, eventId, summary: details.summary });
      },
      deleteEvent: async (userId, eventId) => {
        calendarCalls.push({ op: "DELETE", userId, eventId });
      },
    });
    await prisma.appointment.update({
      where: { id: appointmentId },
      data: { patientCalendarEventId: "evt_patient_existing" },
    });

    // Give doctor2 a "Dr. Dr." name to verify duplicate Dr. normalization on reschedule
    await prisma.user.update({
      where: { id: fixtures.doctor2.userId },
      data: { name: "Dr. Dr. Vikram Patel" },
    });

    calendarCalls.length = 0;
    const reschedRes = await fetch(`${testEnv.baseUrl}/appointments/${appointmentId}/reschedule`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.admin.token}` },
      body: JSON.stringify({
        newDoctorId: fixtures.doctor2.id,
        newSlotStart: slotsDoc2[0].toISOString(),
      }),
    });
    assert.equal(reschedRes.status, 200);
    const reschedBody = await reschedRes.json();

    // Old doctor's event deleted under doctor1 userId; new doctor's event created under doctor2 userId; patient event updated preserving ID
    assert.ok(
      calendarCalls.some((c) => c.op === "DELETE" && c.userId === fixtures.doctor.userId && c.eventId === originalDoctorEventId)
    );
    assert.ok(
      calendarCalls.some((c) => c.op === "CREATE" && c.userId === fixtures.doctor2.userId)
    );
    assert.ok(
      calendarCalls.some((c) => c.op === "UPDATE" && c.userId === fixtures.patient2.id && c.eventId === "evt_patient_existing")
    );
    assert.notEqual(reschedBody.doctorCalendarEventId, originalDoctorEventId);

    // Reschedule notification to patient avoids "Dr. Dr."
    const patientNotif = await prisma.notification.findFirst({
      where: { recipientId: fixtures.patient2.id, type: "APPOINTMENT_RESCHEDULED" },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(patientNotif.message.includes("Dr. Vikram Patel"));
    assert.ok(!patientNotif.message.includes("Dr. Dr."));
    assert.equal(formatDoctorDisplayName("Dr. Dr. Vikram Patel"), "Dr. Vikram Patel");
    assert.equal(formatDoctorName("Dr.Dr. Vikram Patel"), "Dr. Vikram Patel");

    // Frontend integration wording never claims guaranteed inbox delivery when transport accepts
    const uiSummary = formatIntegrationSummary(confirmBody.integrations, "patient");
    assert.ok(!uiSummary.email.text.toLowerCase().includes("delivered to inbox"));
    assert.ok(uiSummary.calendar.text.toLowerCase().includes("not connected"));
  });

  it("4. Appointment classification: distinguishes upcoming, ongoing & overdue BOOKED visits, keeps overdue chartable, and updates admin metrics", async () => {
    const now = new Date();
    const pastStart = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const pastEnd = new Date(now.getTime() - 90 * 60 * 1000);
    const ongoingStart = new Date(now.getTime() - 10 * 60 * 1000);
    const ongoingEnd = new Date(now.getTime() + 20 * 60 * 1000);
    const futureStart = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const futureEnd = new Date(futureStart.getTime() + 30 * 60 * 1000);

    const [overdueAppt, ongoingAppt, futureAppt] = await Promise.all([
      prisma.appointment.create({
        data: { doctorId: fixtures.doctor.id, patientId: fixtures.patient1.id, slotStart: pastStart, slotEnd: pastEnd, status: "BOOKED" },
      }),
      prisma.appointment.create({
        data: { doctorId: fixtures.doctor.id, patientId: fixtures.patient1.id, slotStart: ongoingStart, slotEnd: ongoingEnd, status: "BOOKED" },
      }),
      prisma.appointment.create({
        data: { doctorId: fixtures.doctor.id, patientId: fixtures.patient2.id, slotStart: futureStart, slotEnd: futureEnd, status: "BOOKED" },
      }),
    ]);

    assert.equal(classifyAppointmentTemporal(overdueAppt, now), "OVERDUE");
    assert.equal(classifyAppointmentTemporal(ongoingAppt, now), "ONGOING");
    assert.equal(classifyAppointmentTemporal(futureAppt, now), "UPCOMING");
    assert.equal(frontendClassifyAppointmentTemporal(overdueAppt, now), "OVERDUE");

    const split = splitBookedAppointments([overdueAppt, ongoingAppt, futureAppt], now);
    assert.equal(split.overdue.length, 1);
    assert.equal(split.ongoing.length, 1);
    assert.equal(split.upcoming.length, 1);
    assert.equal(split.activeUpcoming.length, 2);

    // Admin analytics excludes overdue past BOOKED rows from activeQueueCount & upcomingCount
    const analyticsRes = await fetch(`${testEnv.baseUrl}/admin/analytics`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(analyticsRes.status, 200);
    const analytics = await analyticsRes.json();
    assert.equal(analytics.bookedCount, 3);
    assert.equal(analytics.overdueCount, 1);
    assert.equal(analytics.ongoingCount, 1);
    assert.equal(analytics.upcomingCount, 1);
    assert.equal(analytics.activeQueueCount, 2);

    // Overdue appointment remains open for doctor charting & completion (no auto-cancel / no-show)
    const completeRes = await fetch(`${testEnv.baseUrl}/appointments/${overdueAppt.id}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixtures.doctor.token}` },
      body: JSON.stringify({
        clinicalNotes: "Charted post-visit clinical findings.",
        prescription: [{ drug: "Cetirizine", dose: "10mg", frequency: "once daily", days: 3 }],
      }),
    });
    assert.equal(completeRes.status, 200);
    const completed = await prisma.appointment.findUnique({ where: { id: overdueAppt.id } });
    assert.equal(completed.status, "COMPLETED");
  });

  it("5. Audit stats & case-insensitive search: separates failed logins from security incidents and supports insensitive contains", async () => {
    await recordAuthEvent({
      action: AuditAction.LOGIN_SUCCESS,
      actorId: fixtures.patient1.id,
      actorRole: "PATIENT",
      success: true,
    });
    await recordAuthEvent({
      action: AuditAction.LOGIN_FAILURE,
      actorRole: "ANONYMOUS",
      success: false,
      metadata: { reason: "INVALID_CREDENTIALS" },
    });
    await recordSecurityEvent({
      action: AuditAction.AUTHORIZATION_DENIED,
      reason: "Unauthorized access",
      resourceType: "APPOINTMENT",
    });

    const statsRes = await fetch(`${testEnv.baseUrl}/admin/audit-logs/stats`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(statsRes.status, 200);
    const stats = await statsRes.json();
    assert.equal(stats.successfulEvents, 1);
    assert.equal(stats.failedEvents, 2);
    assert.equal(stats.failedLoginAttempts, 1);
    assert.equal(stats.securityEvents, 1);
    assert.equal(stats.flaggedSecurityEvents, 1);
    assert.equal(stats.authorizationFailures, 1);
    assert.equal(stats.recentSecurityEvents.length, 1);
    assert.equal(stats.recentSecurityEvents[0].action, AuditAction.AUTHORIZATION_DENIED);

    // Case-insensitive search on /doctors?specialization and /admin/audit-logs?search
    const docSearch = await fetch(`${testEnv.baseUrl}/doctors?specialization=cardio`);
    assert.equal(docSearch.status, 200);
    const docResults = await docSearch.json();
    assert.ok(docResults.some((d) => d.specialization.toLowerCase().includes("cardio")));

    const auditSearch = await fetch(`${testEnv.baseUrl}/admin/audit-logs?search=authorization_denied`, {
      headers: { Authorization: `Bearer ${fixtures.admin.token}` },
    });
    assert.equal(auditSearch.status, 200);
    const auditBody = await auditSearch.json();
    assert.ok(auditBody.logs.some((l) => l.action === "AUTHORIZATION_DENIED"));
  });

  it("6. Email retry reliability: atomic concurrent claiming, bounded retries, safe non-reclaim of RETRYING & expiry suppression", async () => {
    let sendCount = 0;
    setEmailTransportMock({
      sendMail: async () => {
        sendCount += 1;
        await new Promise((r) => setTimeout(r, 30));
        return { messageId: `sent-${sendCount}` };
      },
    });

    // Normal FAILED row (attempts: 1) vs maxed-out FAILED row (attempts: 5) vs in-flight/unclaimed RETRYING row
    const normalFailed = await prisma.emailLog.create({
      data: {
        toEmail: "one@clinic.test",
        subject: "Concurrent Test",
        body: "Body",
        type: "BOOKING_CONFIRMATION",
        status: "FAILED",
        attempts: 1,
      },
    });
    const maxedFailed = await prisma.emailLog.create({
      data: {
        toEmail: "maxed@clinic.test",
        subject: "Maxed Out",
        body: "Body",
        type: "BOOKING_CONFIRMATION",
        status: "FAILED",
        attempts: 5,
      },
    });
    const retryingRow = await prisma.emailLog.create({
      data: {
        toEmail: "inflight@clinic.test",
        subject: "In-flight RETRYING",
        body: "Body",
        type: "BOOKING_CONFIRMATION",
        status: "RETRYING",
        attempts: 1,
        createdAt: new Date(Date.now() - 30 * 60 * 1000),
      },
    });
    // Past appointment reminder -> must be marked EXPIRED, never sent
    const pastSlot = new Date(Date.now() - 48 * 60 * 60 * 1000);
    const pastAppt = await prisma.appointment.create({
      data: {
        doctorId: fixtures.doctor.id,
        patientId: fixtures.patient1.id,
        slotStart: pastSlot,
        slotEnd: new Date(pastSlot.getTime() + 30 * 60000),
        status: "BOOKED",
      },
    });
    const staleApptReminder = await prisma.emailLog.create({
      data: {
        toEmail: "expired@clinic.test",
        subject: "Passed Appt",
        body: "Body",
        type: "APPOINTMENT_REMINDER",
        status: "FAILED",
        attempts: 1,
        appointmentId: pastAppt.id,
      },
    });

    // Two concurrent retry workers run in parallel
    await Promise.all([retryFailedEmails(), retryFailedEmails()]);

    // Only normalFailed should be sent (exactly ONCE); RETRYING is not unsafely reclaimed via createdAt
    assert.equal(sendCount, 1);

    const [afterNormal, afterMaxed, afterRetrying, afterExpired] = await Promise.all([
      prisma.emailLog.findUnique({ where: { id: normalFailed.id } }),
      prisma.emailLog.findUnique({ where: { id: maxedFailed.id } }),
      prisma.emailLog.findUnique({ where: { id: retryingRow.id } }),
      prisma.emailLog.findUnique({ where: { id: staleApptReminder.id } }),
    ]);

    assert.equal(afterNormal.status, "SENT");
    assert.equal(afterNormal.attempts, 2);
    assert.equal(afterRetrying.status, "RETRYING");
    assert.equal(afterRetrying.attempts, 1);
    assert.equal(afterMaxed.status, "FAILED");
    assert.equal(afterMaxed.attempts, 5);
    assert.equal(afterExpired.status, "EXPIRED");

    // Failed send increments attempts accurately
    setEmailTransportMock({
      sendMail: async () => {
        throw new Error("Transient 421 error");
      },
    });
    const failingOutcome = await sendEmailDetailed({
      to: "fail@clinic.test",
      subject: "Fail First",
      text: "Hello",
      type: "BOOKING_CONFIRMATION",
    });
    assert.equal(failingOutcome.ok, false);
    assert.equal(failingOutcome.status, "QUEUED_FOR_RETRY");
    assert.equal(failingOutcome.queuedForRetry, true);

    await retryFailedEmails();
    const afterRetryFail = await prisma.emailLog.findUnique({ where: { id: failingOutcome.logId } });
    assert.equal(afterRetryFail.status, "FAILED");
    assert.equal(afterRetryFail.attempts, 2);
    assert.equal(afterRetryFail.lastError, "Transient 421 error");
  });

  it("7. Hold countdown helpers & UI polish: computes MM:SS from authoritative holdExpiresAt and maintains high-contrast light badges", () => {
    const baseMs = new Date("2030-01-01T10:00:00.000Z").getTime();
    const expiresIso = new Date(baseMs + 5 * 60 * 1000).toISOString();

    assert.equal(getHoldRemainingSeconds(expiresIso, baseMs), 300);
    assert.equal(formatHoldCountdown(300), "05:00");
    assert.equal(getHoldRemainingSeconds(expiresIso, baseMs + 235_000), 65);
    assert.equal(formatHoldCountdown(65), "01:05");
    assert.equal(getHoldRemainingSeconds(expiresIso, baseMs + 300_000), 0);
    assert.equal(getHoldRemainingSeconds(expiresIso, baseMs + 310_000), 0);
    assert.equal(formatHoldCountdown(0), "00:00");
    assert.equal(getHoldRemainingSeconds(null, baseMs), 0);

    const auditCenterSource = fs.readFileSync(
      path.resolve(__dirname, "../../frontend/src/pages/admin/AuditCenter.jsx"),
      "utf8"
    );
    assert.ok(!auditCenterSource.includes("dark:text-"), "Audit badges must not switch to low-contrast dark-mode text inside light glass cards");
  });
});
