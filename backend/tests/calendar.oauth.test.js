import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, getTestFixtures, resetDatabase, getFutureClinicDateStr } from './helpers.js';
import prisma from '../src/utils/db.js';
import { getDoctorScheduleSlots } from '../src/routes/doctors.js';
import {
  setCalendarClientMock,
  createOAuthState,
  verifyOAuthState,
  createCalendarEvent,
  updateCalendarEvent,
  deleteCalendarEvent,
} from '../src/services/calendar.js';

describe('Phase 4: Google Calendar & OAuth Tests', () => {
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
    setCalendarClientMock(null);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase();
    setCalendarClientMock(null);
  });

  it('verifies Google Calendar lifecycle: Create on booking -> Update on reschedule -> Delete on cancel', async () => {
    const calendarLog = [];
    setCalendarClientMock({
      createEvent: async (userId, data) => {
        const id = 'evt_' + Math.random().toString(36).slice(2, 8);
        calendarLog.push({ type: 'CREATE', userId, id, data });
        return id;
      },
      updateEvent: async (userId, eventId, data) => {
        calendarLog.push({ type: 'UPDATE', userId, eventId, data });
      },
      deleteEvent: async (userId, eventId) => {
        calendarLog.push({ type: 'DELETE', userId, eventId });
      },
    });

    const slots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(1, 7));
    const slot1 = slots[0];
    const slot2 = slots[1];

    // 1. Hold and Confirm -> creates events
    const holdRes = await fetch(`${baseUrl}/appointments/hold`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slot1.toISOString() }),
    });
    const holdData = await holdRes.json();

    const confirmRes = await fetch(`${baseUrl}/appointments/${holdData.appointmentId}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ symptomText: 'General checkup' }),
    });
    assert.equal(confirmRes.status, 200);

    const creates = calendarLog.filter((l) => l.type === 'CREATE');
    assert.equal(creates.length, 2, 'Should create calendar events for patient and doctor');

    // 2. Reschedule -> updates existing events with new time
    const rescheduleRes = await fetch(`${baseUrl}/appointments/${holdData.appointmentId}/reschedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ newSlotStart: slot2.toISOString() }),
    });
    assert.equal(rescheduleRes.status, 200);

    const updates = calendarLog.filter((l) => l.type === 'UPDATE');
    assert.equal(updates.length, 2, 'Should update calendar events for patient and doctor');
    assert.equal(updates[0].data.start.toISOString(), slot2.toISOString());

    // 3. Cancel -> deletes calendar events
    const cancelRes = await fetch(`${baseUrl}/appointments/${holdData.appointmentId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fixtures.patient1.token}` },
    });
    assert.equal(cancelRes.status, 200);

    const deletes = calendarLog.filter((l) => l.type === 'DELETE');
    assert.equal(deletes.length, 2, 'Should delete calendar events on cancel');
  });

  it('guarantees appointment database state remains correct when Calendar API is down', async () => {
    // Mock throwing error on all calendar operations
    setCalendarClientMock({
      createEvent: async () => {
        throw new Error('Google Calendar 500 Internal Error');
      },
      updateEvent: async () => {
        throw new Error('Google Calendar 500 Internal Error');
      },
      deleteEvent: async () => {
        throw new Error('Google Calendar 500 Internal Error');
      },
    });

    const slots = getDoctorScheduleSlots(fixtures.doctor, getFutureClinicDateStr(1, 7));
    const slot1 = slots[2];

    const holdRes = await fetch(`${baseUrl}/appointments/hold`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ doctorId: fixtures.doctor.id, slotStart: slot1.toISOString() }),
    });
    const holdData = await holdRes.json();

    // Confirm booking must succeed in DB even if Google Calendar throws
    const confirmRes = await fetch(`${baseUrl}/appointments/${holdData.appointmentId}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixtures.patient1.token}` },
      body: JSON.stringify({ symptomText: 'Ear pain' }),
    });
    assert.equal(confirmRes.status, 200);

    const appt = await prisma.appointment.findUnique({ where: { id: holdData.appointmentId } });
    assert.equal(appt.status, 'BOOKED');
  });

  it('verifies OAuth state security: one-time consumption, tamper protection, replay prevention, and expiration', async () => {
    const userId = fixtures.patient1.id;

    // 1. Valid state creation and consumption
    const state = await createOAuthState(userId);
    assert.ok(state);

    const firstVerify = await verifyOAuthState(state);
    assert.equal(firstVerify, userId);

    // 2. Replay attack attempt on consumed state -> returns null
    const replayVerify = await verifyOAuthState(state);
    assert.equal(replayVerify, null);

    // 3. Expired state -> returns null
    const expiredState = await createOAuthState(userId);
    await prisma.oAuthState.update({
      where: { state: expiredState },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expiredVerify = await verifyOAuthState(expiredState);
    assert.equal(expiredVerify, null);

    // 4. Unknown/tampered state -> returns null
    const badVerify = await verifyOAuthState('non-existent-or-tampered-state-token');
    assert.equal(badVerify, null);
  });

  it('verifies Google Sign-In authorization URL construction and state generation', async () => {
    const res = await fetch(`${baseUrl}/auth/google/url`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.url, 'Should return OAuth URL');

    const urlObj = new URL(data.url);
    assert.equal(urlObj.hostname, 'accounts.google.com');
    assert.equal(urlObj.searchParams.get('client_id'), process.env.GOOGLE_CLIENT_ID);
    assert.equal(urlObj.searchParams.get('redirect_uri'), process.env.GOOGLE_REDIRECT_URI);
    assert.equal(urlObj.searchParams.get('response_type'), 'code');

    const stateParam = urlObj.searchParams.get('state');
    assert.ok(stateParam, 'OAuth URL must include cryptographically random state parameter');

    // State must be stored in DB under AUTH_LOGIN
    const stateRow = await prisma.oAuthState.findUnique({ where: { state: stateParam } });
    assert.ok(stateRow, 'State must be recorded in OAuthState table');
    assert.equal(stateRow.userId, 'AUTH_LOGIN');
    assert.equal(stateRow.used, false);
  });

  it('rejects Google OAuth callback when code or state is missing or invalid', async () => {
    // 1. Missing state
    const resNoState = await fetch(`${baseUrl}/calendar/oauth/callback?code=mock_code`);
    assert.equal(resNoState.status, 400);
    const textNoState = await resNoState.text();
    assert.ok(textNoState.includes('Missing authorization code or state parameter'));

    // 2. Missing code
    const resNoCode = await fetch(`${baseUrl}/calendar/oauth/callback?state=mock_state`);
    assert.equal(resNoCode.status, 400);

    // 3. Invalid/tampered state
    const resBadState = await fetch(`${baseUrl}/calendar/oauth/callback?code=mock_code&state=non_existent_state`);
    assert.equal(resBadState.status, 400);
    const textBadState = await resBadState.text();
    assert.ok(textBadState.includes('Invalid or expired OAuth state'));
  });

  it('completes Google Sign-In flow via secure exchange code handoff: zero tokens in URL, atomic code consumption, and replay protection', async () => {
    const googleUserEmail = `google.patient.${Date.now()}@example.com`;
    const googleUserName = 'Google Test Patient';

    setCalendarClientMock({
      handleLogin: async (code) => {
        assert.equal(code, 'valid_google_auth_code');
        return await prisma.user.create({
          data: {
            name: googleUserName,
            email: googleUserEmail,
            passwordHash: 'oauth_managed_no_plain_password',
            role: 'PATIENT',
            isEmailVerified: true,
          },
        });
      },
    });

    const state = await createOAuthState('AUTH_LOGIN');

    const res = await fetch(`${baseUrl}/calendar/oauth/callback?code=valid_google_auth_code&state=${state}`, {
      redirect: 'manual',
    });

    assert.equal(res.status, 302, 'Should redirect to frontend login with exchangeCode');
    const location = res.headers.get('location');
    assert.ok(location, 'Must contain Location header');
    assert.ok(location.startsWith(process.env.FRONTEND_URL || 'http://localhost:5173'));

    const redirectUrl = new URL(location);
    const exchangeCode = redirectUrl.searchParams.get('exchangeCode');
    const tokenInUrl = redirectUrl.searchParams.get('token');
    const refreshTokenInUrl = redirectUrl.searchParams.get('refreshToken');
    const userInUrl = redirectUrl.searchParams.get('user');

    // SECURITY ASSERTIONS: ZERO SENSITIVE DATA IN BROWSER URL
    assert.ok(exchangeCode, 'Redirect URL must contain an opaque single-use exchangeCode');
    assert.equal(tokenInUrl, null, 'CRITICAL: JWT access token must NEVER appear in the redirect URL');
    assert.equal(refreshTokenInUrl, null, 'CRITICAL: Refresh token must NEVER appear in the redirect URL');
    assert.equal(userInUrl, null, 'CRITICAL: User JSON must NEVER appear in the redirect URL');

    // State must be marked used to prevent OAuth callback replay
    const consumedState = await prisma.oAuthState.findUnique({ where: { state } });
    assert.equal(consumedState.used, true);

    // Replaying same callback with consumed state must fail
    const replayRes = await fetch(`${baseUrl}/calendar/oauth/callback?code=valid_google_auth_code&state=${state}`, {
      redirect: 'manual',
    });
    assert.equal(replayRes.status, 400);

    // SECURE BACKEND EXCHANGE: Exchange single-use exchangeCode for session JWT
    const exchangeRes = await fetch(`${baseUrl}/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exchangeCode }),
    });

    assert.equal(exchangeRes.status, 200, 'Exchange code should successfully resolve to JWT session');
    const sessionData = await exchangeRes.json();
    assert.ok(sessionData.token, 'Exchange response must return signed JWT in JSON body');
    assert.ok(sessionData.user, 'Exchange response must return user DTO in JSON body');
    assert.equal(sessionData.user.email, googleUserEmail);
    assert.equal(sessionData.user.name, googleUserName);
    assert.equal(sessionData.user.role, 'PATIENT');
    assert.equal(sessionData.user.passwordHash, undefined, 'passwordHash must never be exposed');

    // REPLAY ATTACK ON EXCHANGE CODE: Code must be consumed and unusable again
    const replayExchangeRes = await fetch(`${baseUrl}/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exchangeCode }),
    });
    assert.equal(replayExchangeRes.status, 400, 'Replaying exchange code must be rejected with 400');

    // TAMPERED EXCHANGE CODE:
    const tamperedExchangeRes = await fetch(`${baseUrl}/auth/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exchangeCode: 'tampered-invalid-exchange-token' }),
    });
    assert.equal(tamperedExchangeRes.status, 400, 'Tampered exchange code must be rejected with 400');
  });
});

