import { Router } from "express";
import prisma from "../utils/db.js";
import { requireAuth } from "../middleware/auth.js";
import {
  getAuthUrl,
  handleOAuthCallback,
  createOAuthState,
  verifyOAuthState,
  handleGoogleAuthLogin,
} from "../services/calendar.js";
import { signToken, publicUser } from "./auth.js";
import { recordAuthEvent, AuditAction } from "../services/audit.js";

const router = Router();
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";

// Returns the Google consent URL with a one-time server-side state token
router.get("/oauth/url", requireAuth, async (req, res) => {
  try {
    const signedState = await createOAuthState(req.user.id);
    const url = getAuthUrl(signedState);
    res.json({ url });
  } catch (err) {
    console.error("[calendar] Failed to create OAuth url:", err.message);
    res.status(500).json({ error: "Failed to generate OAuth URL" });
  }
});

// Google redirects here after consent — validates one-time state and expiration
router.get("/oauth/callback", async (req, res) => {
  const { code, state } = req.query;
  if (!state || !code) {
    return res.status(400).send("<h3>Missing authorization code or state parameter.</h3>");
  }

  const userId = await verifyOAuthState(state);
  if (!userId) {
    return res.status(400).send("<h3>Invalid or expired OAuth state. Please try connecting your calendar again.</h3>");
  }

  // Case 1: Google Sign-In / Login
  if (userId === "AUTH_LOGIN") {
    try {
      const user = await handleGoogleAuthLogin(code, req);

      await recordAuthEvent({
        req,
        action: AuditAction.GOOGLE_LOGIN_SUCCESS,
        actorId: user.id,
        actorRole: user.role,
        success: true,
        metadata: { email: user.email, authProvider: "GOOGLE" },
      });

      // Generate single-use 60-second exchange code for secure frontend handoff (zero tokens in URL)
      const exchangeCode = await createOAuthState(`EXCHANGE:${user.id}`, 60 * 1000);
      return res.redirect(`${FRONTEND_URL}/login?exchangeCode=${encodeURIComponent(exchangeCode)}`);
    } catch (err) {
      console.error("[auth] Google sign-in callback failed:", err.message);
      await recordAuthEvent({
        req,
        action: AuditAction.GOOGLE_LOGIN_FAILURE,
        actorRole: "ANONYMOUS",
        success: false,
        metadata: { reason: "GOOGLE_OAUTH_FAILED" },
      });
      return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent("Google authentication failed. Please try again or use standard login.")}`);
    }
  }

  // Case 2: Google Calendar Linking for Authenticated User
  try {
    await handleOAuthCallback(code, userId);
    res.send("<h3>Google Calendar connected successfully! You can close this tab and return to the clinic portal.</h3>");
  } catch (err) {
    console.error("[calendar] OAuth callback error:", err.message);
    res.status(500).send("<h3>Failed to connect Google Calendar.</h3>");
  }
});

// Check if authenticated user has connected Google Calendar
router.get("/status", requireAuth, async (req, res) => {
  const tokenRow = await prisma.googleToken.findUnique({
    where: { userId: req.user.id },
    select: { id: true, accessToken: true, refreshToken: true, expiryDate: true },
  });
  const hasUsableToken = Boolean(
    tokenRow &&
      (tokenRow.refreshToken ||
        (tokenRow.accessToken && tokenRow.expiryDate && new Date(tokenRow.expiryDate).getTime() > Date.now()))
  );
  res.json({
    connected: hasUsableToken,
    hasRefreshToken: Boolean(tokenRow?.refreshToken),
  });
});

export default router;
