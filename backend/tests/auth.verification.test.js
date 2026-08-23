import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, getTestFixtures, resetDatabase } from './helpers.js';
import prisma from '../src/utils/db.js';

describe('Phase 4: Email Verification & Authentication Tests', () => {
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

  it('completes the full registration -> email verification -> login workflow', async () => {
    const testEmail = `patient.verify.${Date.now()}@clinic.test`;
    const password = 'SecurePassword123!';

    // 1. Register a new patient
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Jane Doe',
        email: testEmail,
        password,
      }),
    });
    assert.equal(regRes.status, 201);
    const regData = await regRes.json();
    assert.equal(regData.success, true);
    assert.equal(regData.requiresVerification, true);
    assert.equal(regData.user.role, 'PATIENT');

    // 2. Verify in DB: User is created with isEmailVerified = false
    const userInDb = await prisma.user.findUnique({ where: { email: testEmail } });
    assert.ok(userInDb);
    assert.equal(userInDb.isEmailVerified, false);

    // 3. Verify EmailLog was created for verification email
    const emailLogs = await prisma.emailLog.findMany({
      where: { toEmail: testEmail, type: 'EMAIL_VERIFICATION' },
    });
    assert.equal(emailLogs.length, 1);
    assert.ok(emailLogs[0].body.includes('verify-email?token='));

    // 4. Attempt login BEFORE email verification -> MUST return 403 Forbidden
    const unverifiedLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail, password }),
    });
    assert.equal(unverifiedLoginRes.status, 403);
    const unverifiedLoginData = await unverifiedLoginRes.json();
    assert.equal(unverifiedLoginData.requiresVerification, true);

    // 5. Retrieve verification token from database
    const tokenRecord = await prisma.emailVerificationToken.findFirst({
      where: { userId: userInDb.id, used: false },
    });
    assert.ok(tokenRecord);
    assert.ok(tokenRecord.token);

    // 6. Attempt verification with invalid/tampered token -> 400
    const badVerifyRes = await fetch(`${baseUrl}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'non-existent-token-123' }),
    });
    assert.equal(badVerifyRes.status, 400);

    // 7. Verify email with valid token -> 200 + auto-login session
    const verifyRes = await fetch(`${baseUrl}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tokenRecord.token }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyData = await verifyRes.json();
    assert.equal(verifyData.success, true);
    assert.ok(verifyData.token);
    assert.equal(verifyData.user.email, testEmail);

    // 8. Verify DB state after verification
    const updatedUser = await prisma.user.findUnique({ where: { email: testEmail } });
    assert.equal(updatedUser.isEmailVerified, true);
    const updatedToken = await prisma.emailVerificationToken.findUnique({ where: { id: tokenRecord.id } });
    assert.equal(updatedToken.used, true);

    // 9. Replay attack: Re-using the same verification token -> 400
    const replayVerifyRes = await fetch(`${baseUrl}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tokenRecord.token }),
    });
    assert.equal(replayVerifyRes.status, 400);

    // 10. Login AFTER email verification -> MUST succeed (200)
    const verifiedLoginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail, password }),
    });
    assert.equal(verifiedLoginRes.status, 200);
    const verifiedLoginData = await verifiedLoginRes.json();
    assert.ok(verifiedLoginData.token);
    assert.equal(verifiedLoginData.user.email, testEmail);
  });

  it('rejects expired verification tokens and supports resending fresh verification links', async () => {
    const testEmail = `patient.expired.${Date.now()}@clinic.test`;
    const password = 'SecurePassword123!';

    // Register
    await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Expired Test', email: testEmail, password }),
    });

    const user = await prisma.user.findUnique({ where: { email: testEmail } });
    const originalToken = await prisma.emailVerificationToken.findFirst({ where: { userId: user.id } });

    // Manually expire the token in database
    await prisma.emailVerificationToken.update({
      where: { id: originalToken.id },
      data: { expiresAt: new Date(Date.now() - 3600 * 1000) },
    });

    // Verification attempt on expired token -> 400
    const expiredRes = await fetch(`${baseUrl}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: originalToken.token }),
    });
    assert.equal(expiredRes.status, 400);

    // Request resend verification
    const resendRes = await fetch(`${baseUrl}/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail }),
    });
    assert.equal(resendRes.status, 200);

    // Verify a new unused token was generated
    const freshToken = await prisma.emailVerificationToken.findFirst({
      where: { userId: user.id, used: false },
    });
    assert.ok(freshToken);
    assert.notEqual(freshToken.token, originalToken.token);

    // Verify with fresh token -> succeeds
    const verifyFreshRes = await fetch(`${baseUrl}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: freshToken.token }),
    });
    assert.equal(verifyFreshRes.status, 200);
  });
});
