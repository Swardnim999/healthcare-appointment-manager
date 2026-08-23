import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import prisma from "../utils/db.js";
import { sendEmail } from "../services/email.js";
import { recordAuthEvent, AuditAction } from "../services/audit.js";
import { createOAuthState, verifyOAuthState, getOAuthClient } from "../services/calendar.js";

const router = Router();
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";

/**
 * Helper to sign JWT token
 */
export function signToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, email: user.email, name: user.name },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );
}

/**
 * Helper to strip sensitive fields
 */
export function publicUser(user) {
  const { passwordHash, ...rest } = user;
  return rest;
}

/**
 * POST /api/auth/register
 * Public registration creates a PATIENT account with isEmailVerified=false and sends a verification email.
 */
router.post("/register", async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ error: "name, email, password are required" });
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return res.status(409).json({ error: "Email already registered" });

  const passwordHash = await bcrypt.hash(password, 10);
  // Public self-registration ALWAYS creates PATIENT accounts.
  const user = await prisma.user.create({
    data: {
      name,
      email,
      passwordHash,
      role: "PATIENT",
      isEmailVerified: false,
    },
  });

  // Generate a secure 24-hour verification token
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  await prisma.emailVerificationToken.create({
    data: {
      token,
      userId: user.id,
      expiresAt,
    },
  });

  const verificationUrl = `${FRONTEND_URL}/verify-email?token=${token}`;

  await sendEmail({
    to: user.email,
    subject: "Verify your Vitalis Health account",
    text: `Welcome to Vitalis Health, ${name}!\n\nPlease verify your email address to activate your account by clicking the link below:\n\n${verificationUrl}\n\nThis verification link will expire in 24 hours.\n\nIf you did not create an account, you can safely ignore this email.`,
    type: "EMAIL_VERIFICATION",
  });

  await recordAuthEvent({
    req,
    action: AuditAction.REGISTER,
    actorId: user.id,
    actorRole: user.role,
    success: true,
    metadata: { email: user.email, name: user.name },
  });

  res.status(201).json({
    success: true,
    message: "Registration successful. Please check your email to verify your account.",
    requiresVerification: true,
    user: publicUser(user),
  });
});

/**
 * POST /api/auth/login
 * Verifies credentials and checks isEmailVerified invariant.
 */
router.post("/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required" });
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    await recordAuthEvent({
      req,
      action: AuditAction.LOGIN_FAILURE,
      actorRole: "ANONYMOUS",
      success: false,
      metadata: { attemptedEmail: email, reason: "INVALID_CREDENTIALS" },
    });
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    await recordAuthEvent({
      req,
      action: AuditAction.LOGIN_FAILURE,
      actorId: user.id,
      actorRole: user.role,
      success: false,
      metadata: { attemptedEmail: email, reason: "INVALID_CREDENTIALS" },
    });
    return res.status(401).json({ error: "Invalid credentials" });
  }

  if (!user.isEmailVerified) {
    await recordAuthEvent({
      req,
      action: AuditAction.LOGIN_FAILURE,
      actorId: user.id,
      actorRole: user.role,
      success: false,
      metadata: { email: user.email, reason: "UNVERIFIED_EMAIL" },
    });
    return res.status(403).json({
      error: "Please verify your email address before logging in.",
      requiresVerification: true,
      email: user.email,
    });
  }

  await recordAuthEvent({
    req,
    action: AuditAction.LOGIN_SUCCESS,
    actorId: user.id,
    actorRole: user.role,
    success: true,
    metadata: { email: user.email },
  });

  const token = signToken(user);
  res.json({ token, user: publicUser(user) });
});

/**
 * POST /api/auth/verify-email
 * Verifies a token and activates the user account.
 */
router.post("/verify-email", async (req, res) => {
  const { token } = req.body;
  if (!token) {
    return res.status(400).json({ error: "Verification token is required" });
  }

  const tokenRecord = await prisma.emailVerificationToken.findUnique({
    where: { token },
    include: { user: true },
  });

  if (!tokenRecord || tokenRecord.used) {
    return res.status(400).json({ error: "Invalid or already used verification link." });
  }

  if (tokenRecord.expiresAt < new Date()) {
    return res.status(400).json({
      error: "Verification link has expired. Please request a new verification link.",
      expired: true,
    });
  }

  // Atomically mark token as used and verify user account
  const [, updatedUser] = await prisma.$transaction([
    prisma.emailVerificationToken.update({
      where: { id: tokenRecord.id },
      data: { used: true },
    }),
    prisma.user.update({
      where: { id: tokenRecord.userId },
      data: { isEmailVerified: true },
    }),
  ]);

  const authToken = signToken(updatedUser);

  await recordAuthEvent({
    req,
    action: AuditAction.EMAIL_VERIFIED,
    actorId: updatedUser.id,
    actorRole: updatedUser.role,
    success: true,
    metadata: { email: updatedUser.email },
  });

  res.json({
    success: true,
    message: "Email verified successfully! You are now logged in.",
    token: authToken,
    user: publicUser(updatedUser),
  });
});

/**
 * POST /api/auth/resend-verification
 * Resends a fresh verification email to an unverified user.
 */
router.post("/resend-verification", async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: "Email is required" });
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.isEmailVerified) {
    // Return positive response to prevent user enumeration
    return res.json({
      success: true,
      message: "If an unverified account exists with that email, a verification link has been sent.",
    });
  }

  // Invalidate any existing unused tokens
  await prisma.emailVerificationToken.updateMany({
    where: { userId: user.id, used: false },
    data: { used: true },
  });

  // Generate new token
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  await prisma.emailVerificationToken.create({
    data: {
      token,
      userId: user.id,
      expiresAt,
    },
  });

  const verificationUrl = `${FRONTEND_URL}/verify-email?token=${token}`;

  await sendEmail({
    to: user.email,
    subject: "Verify your Vitalis Health account",
    text: `Hello ${user.name},\n\nPlease verify your email address to activate your Vitalis Health account by clicking the link below:\n\n${verificationUrl}\n\nThis verification link will expire in 24 hours.\n\nIf you did not request this, please ignore this email.`,
    type: "EMAIL_VERIFICATION",
  });

  await recordAuthEvent({
    req,
    action: AuditAction.VERIFICATION_RESENT,
    actorId: user.id,
    actorRole: user.role,
    success: true,
    metadata: { email: user.email },
  });

  res.json({
    success: true,
    message: "A fresh verification link has been sent to your email address.",
  });
});

/**
 * GET /api/auth/google/url
 * Returns Google OAuth initiation URL with secure one-time CSRF state token
 */
router.get("/google/url", async (req, res) => {
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_REDIRECT_URI) {
    try {
      const state = await createOAuthState("AUTH_LOGIN");
      const oAuth2Client = getOAuthClient();
      const url = oAuth2Client.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: ["openid", "profile", "email", "https://www.googleapis.com/auth/calendar.events"],
        state,
      });
      return res.json({ url });
    } catch (err) {
      console.error("[auth] Failed to generate Google OAuth URL:", err.message);
      return res.status(500).json({ error: "Failed to generate Google Sign-In URL" });
    }
  }

  res.status(501).json({
    error: "Google OAuth is not configured in this environment. Please configure GOOGLE_CLIENT_ID in .env or use standard email login.",
  });
});

/**
 * POST /api/auth/exchange
 * Atomically exchanges a short-lived (60s), single-use exchange code for a JWT session.
 * Guarantees zero JWT or refresh tokens are exposed in browser URLs or query parameters.
 */
router.post("/exchange", async (req, res) => {
  const { exchangeCode } = req.body;
  if (!exchangeCode || typeof exchangeCode !== "string") {
    return res.status(400).json({ error: "exchangeCode is required" });
  }

  const storedValue = await verifyOAuthState(exchangeCode);
  if (!storedValue || !storedValue.startsWith("EXCHANGE:")) {
    return res.status(400).json({ error: "Invalid or expired exchange code. Please sign in again." });
  }

  const userId = storedValue.replace("EXCHANGE:", "");
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    return res.status(404).json({ error: "User account not found." });
  }

  const token = signToken(user);
  res.json({
    success: true,
    token,
    user: publicUser(user),
  });
});

export default router;
