import { google } from "googleapis";
import crypto from "crypto";
import prisma from "../utils/db.js";
import bcrypt from "bcryptjs";

let mockCalendarClient = null;

export function setCalendarClientMock(mock) {
  mockCalendarClient = mock;
}

export function getCalendarClientMock() {
  return mockCalendarClient;
}

export function getOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

/**
 * Builds googleapis OAuth2 credentials from a GoogleToken row using exact field names.
 */
export function buildOAuthCredentials(tokenRow) {
  if (!tokenRow) return null;
  const creds = {};
  if (tokenRow.accessToken) creds.access_token = tokenRow.accessToken;
  if (tokenRow.refreshToken) creds.refresh_token = tokenRow.refreshToken;
  if (tokenRow.expiryDate) {
    const expiryMs = new Date(tokenRow.expiryDate).getTime();
    if (Number.isFinite(expiryMs)) creds.expiry_date = expiryMs;
  }
  return Object.keys(creds).length > 0 ? creds : null;
}

function classifyCalendarError(err) {
  const status = err?.code || err?.status || err?.response?.status || null;
  const msg = String(err?.message || "").toLowerCase();
  if (
    status === 401 ||
    status === 403 ||
    msg.includes("invalid_grant") ||
    msg.includes("revoked") ||
    msg.includes("invalid_credentials") ||
    msg.includes("token has been expired or revoked")
  ) {
    return "REVOKED_OR_EXPIRED_CREDENTIALS";
  }
  return "CALENDAR_API_ERROR";
}

/**
 * Creates a cryptographically random, one-time, time-limited OAuth state token
 * stored in the OAuthState table.
 */
export async function createOAuthState(userId, ttlMs = 15 * 60 * 1000) {
  const state = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + ttlMs);
  await prisma.oAuthState.create({
    data: {
      state,
      userId,
      expiresAt,
    },
  });
  return state;
}

/**
 * Atomically verifies and consumes the one-time OAuth state token.
 * Prevents replay attacks by marking used=true.
 * Returns the userId if valid and unused, or null if invalid/used/expired.
 */
export async function verifyOAuthState(state) {
  if (!state || typeof state !== "string") return null;
  try {
    return await prisma.$transaction(async (tx) => {
      const row = await tx.oAuthState.findUnique({ where: { state } });
      if (!row) return null;
      if (row.used) return null; // already consumed -> replay prevented
      if (new Date() > row.expiresAt) return null; // expired

      await tx.oAuthState.update({
        where: { state },
        data: { used: true },
      });

      return row.userId;
    });
  } catch {
    return null;
  }
}

export function getAuthUrl(signedState) {
  const oAuth2Client = getOAuthClient();
  return oAuth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: ["https://www.googleapis.com/auth/calendar.events"],
    state: signedState,
  });
}

async function upsertGoogleTokenPreservingRefresh({ userId, tokens }) {
  const existing = await prisma.googleToken.findUnique({ where: { userId } });
  const expiryDate = new Date(tokens.expiry_date || Date.now() + 3600000);
  const accessToken = tokens.access_token || existing?.accessToken || "";
  const refreshToken = tokens.refresh_token || existing?.refreshToken || "";

  if (!accessToken && !refreshToken) {
    throw new Error("OAuth response did not contain usable credentials");
  }

  return await prisma.googleToken.upsert({
    where: { userId },
    update: {
      ...(tokens.access_token ? { accessToken: tokens.access_token } : {}),
      ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
      expiryDate,
    },
    create: {
      userId,
      accessToken,
      refreshToken,
      expiryDate,
    },
  });
}

export async function handleOAuthCallback(code, userId) {
  let tokens;
  if (mockCalendarClient) {
    if (typeof mockCalendarClient.exchangeCode === "function") {
      tokens = await mockCalendarClient.exchangeCode(code, userId);
    } else {
      tokens = {
        access_token: "mock-access-token",
        refresh_token: "mock-refresh-token",
        expiry_date: Date.now() + 3600000,
      };
    }
  } else {
    const oAuth2Client = getOAuthClient();
    const tokenRes = await oAuth2Client.getToken(code);
    tokens = tokenRes.tokens;
  }

  return await upsertGoogleTokenPreservingRefresh({ userId, tokens });
}

/**
 * Handles exchange of authorization code during Google Sign-In,
 * fetches user profile, finds/creates user, and updates googleToken while
 * preserving any existing refresh_token if Google omits it on re-login.
 */
export async function handleGoogleAuthLogin(code, req) {
  if (mockCalendarClient && typeof mockCalendarClient.handleLogin === "function") {
    return await mockCalendarClient.handleLogin(code, req);
  }

  const oAuth2Client = getOAuthClient();
  const { tokens } = await oAuth2Client.getToken(code);
  oAuth2Client.setCredentials(tokens);

  let email;
  let name;
  if (tokens.id_token) {
    try {
      const ticket = await oAuth2Client.verifyIdToken({
        idToken: tokens.id_token,
        audience: process.env.GOOGLE_CLIENT_ID,
      });
      const payload = ticket.getPayload();
      email = payload?.email;
      name = payload?.name;
    } catch (err) {
      console.warn("[calendar] verifyIdToken failed, fetching userinfo:", err.message);
    }
  }

  if (!email) {
    const oauth2 = google.oauth2({ version: "v2", auth: oAuth2Client });
    const userInfo = await oauth2.userinfo.get();
    email = userInfo.data?.email;
    name = userInfo.data?.name;
  }

  if (!email) {
    throw new Error("Unable to retrieve email from Google OAuth response");
  }

  let user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    const randomPassword = crypto.randomBytes(32).toString("hex");
    const passwordHash = await bcrypt.hash(randomPassword, 10);
    user = await prisma.user.create({
      data: {
        name: name || email.split("@")[0],
        email,
        passwordHash,
        role: "PATIENT",
        isEmailVerified: true,
      },
    });
  } else if (!user.isEmailVerified) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { isEmailVerified: true },
    });
  }

  if (tokens.access_token || tokens.refresh_token) {
    await upsertGoogleTokenPreservingRefresh({ userId: user.id, tokens });
  }

  return user;
}

async function getClientForUser(userId) {
  if (!userId) return null;
  if (mockCalendarClient) {
    if (typeof mockCalendarClient.isUserConnected === "function") {
      const connected = await mockCalendarClient.isUserConnected(userId);
      if (!connected) return null;
    }
    return mockCalendarClient;
  }
  const tokenRow = await prisma.googleToken.findUnique({ where: { userId } });
  if (!tokenRow) return null; // user hasn't connected Google Calendar
  const creds = buildOAuthCredentials(tokenRow);
  if (!creds || (!creds.access_token && !creds.refresh_token)) return null;
  const oAuth2Client = getOAuthClient();
  oAuth2Client.setCredentials(creds);
  return oAuth2Client;
}

export async function createCalendarEventDetailed(userId, { summary, description, start, end }) {
  try {
    const auth = await getClientForUser(userId);
    if (!auth) {
      return { status: "NOT_CONNECTED", eventId: null, reason: null };
    }

    if (mockCalendarClient && typeof mockCalendarClient.createEvent === "function") {
      const mockId = await mockCalendarClient.createEvent(userId, { summary, description, start, end });
      if (!mockId) {
        return { status: "NOT_CONNECTED", eventId: null, reason: null };
      }
      return { status: "SYNCHRONIZED", eventId: mockId, reason: null };
    }

    if (mockCalendarClient) {
      return { status: "NOT_CONNECTED", eventId: null, reason: null };
    }

    const calendar = google.calendar({ version: "v3", auth });
    const event = await calendar.events.insert({
      calendarId: "primary",
      requestBody: {
        summary,
        description,
        start: { dateTime: start.toISOString() },
        end: { dateTime: end.toISOString() },
      },
    });
    const eventId = event?.data?.id || null;
    return eventId
      ? { status: "SYNCHRONIZED", eventId, reason: null }
      : { status: "FAILED", eventId: null, reason: "NO_EVENT_ID_RETURNED" };
  } catch (err) {
    const category = classifyCalendarError(err);
    console.error(`[calendar] createCalendarEvent failed [${category}]:`, err.message);
    return { status: "FAILED", eventId: null, reason: category };
  }
}

export async function createCalendarEvent(userId, details) {
  const result = await createCalendarEventDetailed(userId, details);
  return result.eventId;
}

export async function updateCalendarEventDetailed(userId, eventId, { summary, description, start, end }) {
  try {
    const auth = await getClientForUser(userId);
    if (!auth || !eventId) {
      return { status: "NOT_CONNECTED", eventId: eventId || null, reason: null };
    }

    if (mockCalendarClient && typeof mockCalendarClient.updateEvent === "function") {
      await mockCalendarClient.updateEvent(userId, eventId, { summary, description, start, end });
      return { status: "SYNCHRONIZED", eventId, reason: null };
    }

    if (mockCalendarClient) {
      return { status: "NOT_CONNECTED", eventId, reason: null };
    }

    const calendar = google.calendar({ version: "v3", auth });
    await calendar.events.patch({
      calendarId: "primary",
      eventId,
      requestBody: {
        ...(summary && { summary }),
        ...(description && { description }),
        start: { dateTime: start.toISOString() },
        end: { dateTime: end.toISOString() },
      },
    });
    return { status: "SYNCHRONIZED", eventId, reason: null };
  } catch (err) {
    const category = classifyCalendarError(err);
    console.error(`[calendar] updateCalendarEvent failed [${category}]:`, err.message);
    return { status: "FAILED", eventId: eventId || null, reason: category };
  }
}

export async function updateCalendarEvent(userId, eventId, details) {
  await updateCalendarEventDetailed(userId, eventId, details);
}

export async function deleteCalendarEventDetailed(userId, eventId) {
  try {
    const auth = await getClientForUser(userId);
    if (!auth || !eventId) {
      return { status: "NOT_CONNECTED", deleted: false, reason: null };
    }

    if (mockCalendarClient && typeof mockCalendarClient.deleteEvent === "function") {
      await mockCalendarClient.deleteEvent(userId, eventId);
      return { status: "SYNCHRONIZED", deleted: true, reason: null };
    }

    if (mockCalendarClient) {
      return { status: "NOT_CONNECTED", deleted: false, reason: null };
    }

    const calendar = google.calendar({ version: "v3", auth });
    await calendar.events.delete({ calendarId: "primary", eventId });
    return { status: "SYNCHRONIZED", deleted: true, reason: null };
  } catch (err) {
    const category = classifyCalendarError(err);
    console.error(`[calendar] deleteCalendarEvent failed [${category}]:`, err.message);
    return { status: "FAILED", deleted: false, reason: category };
  }
}

export async function deleteCalendarEvent(userId, eventId) {
  await deleteCalendarEventDetailed(userId, eventId);
}
