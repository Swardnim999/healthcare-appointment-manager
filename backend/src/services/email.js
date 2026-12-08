import nodemailer from "nodemailer";
import prisma from "../utils/db.js";
import {
  classifyMedicationRegimen,
  getMedicationReminderStalenessMs,
  parsePrescriptionArray,
} from "../utils/medications.js";

export const MAX_EMAIL_RETRY_ATTEMPTS = 5;
export const DEFAULT_EMAIL_TIMEOUT_MS = 8000;
export const BREVO_API_ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const EMAIL_VERIFICATION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

let transporter = null;
let cachedTransportKey = null;
let mockTransporter = null;

export function setEmailTransportMock(mock) {
  mockTransporter = mock;
}

export function getEmailTransportMock() {
  return mockTransporter;
}

export function getEmailTimeoutMs() {
  const parsed = Number(process.env.EMAIL_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed >= 100 ? parsed : DEFAULT_EMAIL_TIMEOUT_MS;
}

/**
 * Resolves the active email provider cleanly. When BREVO_API_KEY is configured,
 * Brevo is authoritative and SMTP fallback is never triggered implicitly.
 */
export function getEmailTransportProvider() {
  if (mockTransporter) return "MOCK";
  if (process.env.BREVO_API_KEY?.trim()) return "BREVO";
  if (process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim()) return "SMTP";
  return "UNCONFIGURED";
}

export function isEmailTransportConfigured() {
  return getEmailTransportProvider() !== "UNCONFIGURED";
}

/**
 * Parses EMAIL_FROM strings such as "Vitalis Health <sender@domain.com>" or
 * "sender@domain.com" into Brevo's `{ name?, email }` sender object.
 */
export function parseEmailSender(rawFrom) {
  const trimmed = String(rawFrom || "").trim();
  if (!trimmed) return null;

  const angleMatch = trimmed.match(/^(?:"?([^"<]*)"?\s*)?<([^>\s]+)>$/);
  const email = (angleMatch ? angleMatch[2] : trimmed).trim();
  const name = angleMatch?.[1]?.trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return null;
  }

  return name ? { name, email } : { email };
}

/**
 * Identifies synthetic/reserved test email addresses that must never be
 * transmitted to external production email providers.
 */
export function isSyntheticEmailAddress(email) {
  const normalized = String(email || "").trim().toLowerCase();
  const atIdx = normalized.lastIndexOf("@");
  if (atIdx < 0) return false;
  const domain = normalized.slice(atIdx + 1);
  return (
    domain === "clinic.test" ||
    domain.endsWith(".test") ||
    domain.endsWith(".local") ||
    domain.endsWith(".invalid") ||
    domain === "example.com" ||
    domain === "example.org" ||
    domain === "example.net"
  );
}

/**
 * Extracts the verification token from a queued verification email body without
 * assuming a fixed hex-only format (handles hex, UUID, URL-safe, or encoded tokens).
 */
export function extractVerificationTokenFromBody(body) {
  const text = String(body || "");
  if (!text) return null;

  const urlMatches = text.match(/https?:\/\/[^\s"'<>]+/gi) || [];
  if (urlMatches.length > 0) {
    for (const rawUrl of urlMatches) {
      try {
        const parsed = new URL(rawUrl);
        const token = parsed.searchParams.get("token");
        if (token && token.trim()) {
          return token.trim();
        }
      } catch {
        // Malformed URL syntax: do not rescue via fallback regex
      }
    }
    return null;
  }

  const queryMatch = text.match(/(?:^|[\s/"'])[^\s]*[?&]token=([^\s&#"'<>]+)/i);
  if (queryMatch && queryMatch[1]) {
    try {
      const decoded = decodeURIComponent(queryMatch[1]).trim();
      return decoded || null;
    } catch {
      return null;
    }
  }

  return null;
}

function sanitizeEmailErrorMessage(rawMessage) {
  let msg = String(rawMessage || "Email delivery failed")
    .replace(/([?&]token=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/(xkeysib-|api-key\s*[:=]\s*)[^\s,;]+/gi, "$1[REDACTED]")
    .trim();
  if (msg.length > 300) {
    msg = `${msg.slice(0, 297)}...`;
  }
  return msg || "Email delivery failed";
}

async function withEmailTimeout(fn, timeoutMs, onTimeout = null) {
  const controller = new AbortController();
  let timer = null;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          try {
            onTimeout?.();
          } catch {
            // Best-effort connection cleanup only
          }
          const err = new Error(`Email request timed out after ${timeoutMs}ms (delivery outcome uncertain)`);
          err.name = "AbortError";
          err.code = "ETIMEDOUT";
          err.status = 408;
          err.isOverallTimeout = true;
          err.isAmbiguousTimeout = true;
          reject(err);
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function classifyEmailError(err, provider = getEmailTransportProvider()) {
  const status = Number(err?.status ?? err?.statusCode ?? err?.response?.status ?? err?.responseCode ?? 0) || null;
  const code = String(err?.code || err?.cause?.code || "").toUpperCase();
  const msg = String(err?.message || "").toLowerCase();

  if (
    err?.permanent === true ||
    err?.category === "PERMANENT_REJECTION" ||
    code === "EAUTH" ||
    code === "EENVELOPE" ||
    [400, 401, 403, 404, 422].includes(status) ||
    (provider === "SMTP" && status !== null && status >= 550 && status < 560)
  ) {
    return { category: "PERMANENT_REJECTION", retryable: false, status };
  }

  if (status === 429 || err?.category === "RATE_LIMIT") {
    return { category: "RATE_LIMIT", retryable: true, status: 429 };
  }

  // SMTP TCP connect failures occur before transmission and can be retried safely,
  // whereas post-submission or overall HTTPS request aborts leave delivery uncertain.
  if (provider === "SMTP" && err?.command === "CONN" && (code === "ETIMEDOUT" || code === "ESOCKET")) {
    return { category: "TRANSIENT_FAILURE", retryable: true, status: status || 408 };
  }

  if (
    err?.isAmbiguousTimeout ||
    err?.isOverallTimeout ||
    err?.name === "AbortError" ||
    err?.category === "AMBIGUOUS_TIMEOUT" ||
    msg.includes("delivery outcome uncertain")
  ) {
    return { category: "AMBIGUOUS_TIMEOUT", retryable: false, status: status || 408 };
  }

  return { category: "TRANSIENT_FAILURE", retryable: true, status };
}

function formatStoredFailureError(classification, safeError) {
  if (classification.category === "PERMANENT_REJECTION" && !safeError.toLowerCase().includes("permanent rejection")) {
    return sanitizeEmailErrorMessage(`Permanent rejection: ${safeError}`);
  }
  if (classification.category === "AMBIGUOUS_TIMEOUT" && !safeError.toLowerCase().includes("delivery outcome uncertain")) {
    return sanitizeEmailErrorMessage(`${safeError} (delivery outcome uncertain)`);
  }
  return safeError;
}

function isNonRetryableStoredError(lastError) {
  const msg = String(lastError || "").toLowerCase();
  return (
    msg.includes("permanent rejection") ||
    msg.includes("delivery outcome uncertain") ||
    msg.includes("synthetic test")
  );
}

function createBrevoTransporter(apiKey, timeoutMs) {
  return {
    provider: "BREVO",
    sendMail: async ({ from, to, subject, text }) => {
      const sender = parseEmailSender(from || process.env.EMAIL_FROM);
      if (!sender) {
        const cfgErr = new Error("Brevo permanent rejection: EMAIL_FROM must contain a valid verified sender email");
        cfgErr.status = 400;
        cfgErr.permanent = true;
        cfgErr.category = "PERMANENT_REJECTION";
        throw cfgErr;
      }

      const recipient = parseEmailSender(to);
      if (!recipient) {
        const addrErr = new Error("Brevo permanent rejection: invalid recipient email address");
        addrErr.status = 400;
        addrErr.permanent = true;
        addrErr.category = "PERMANENT_REJECTION";
        throw addrErr;
      }

      if (isSyntheticEmailAddress(recipient.email)) {
        const synthErr = new Error("Brevo permanent rejection: synthetic test recipient address blocked");
        synthErr.status = 400;
        synthErr.permanent = true;
        synthErr.category = "PERMANENT_REJECTION";
        throw synthErr;
      }

      return withEmailTimeout(async (signal) => {
        const res = await fetch(BREVO_API_ENDPOINT, {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "api-key": apiKey,
          },
          body: JSON.stringify({
            sender,
            to: [recipient],
            subject,
            textContent: text,
          }),
          signal,
        });

        const rawBody = await res.text();
        let parsed = null;
        try {
          parsed = rawBody ? JSON.parse(rawBody) : null;
        } catch {
          parsed = null;
        }

        if (!res.ok) {
          const safeDetail = sanitizeEmailErrorMessage(parsed?.message || parsed?.code || `HTTP ${res.status}`);
          const err = new Error(
            res.status === 429
              ? `Brevo rate limit exceeded (HTTP 429): ${safeDetail}`
              : [400, 401, 403, 404, 422].includes(res.status)
                ? `Brevo permanent rejection (HTTP ${res.status}): ${safeDetail}`
                : `Brevo transient error (HTTP ${res.status}): ${safeDetail}`
          );
          err.status = res.status;
          err.code = parsed?.code || null;
          if ([400, 401, 403, 404, 422].includes(res.status)) {
            err.permanent = true;
            err.category = "PERMANENT_REJECTION";
          } else if (res.status === 429) {
            err.category = "RATE_LIMIT";
          } else {
            err.category = "TRANSIENT_FAILURE";
          }
          throw err;
        }

        return {
          messageId: parsed?.messageId || `brevo-${Date.now()}`,
          provider: "BREVO",
        };
      }, timeoutMs);
    },
  };
}

export function getTransporter() {
  if (mockTransporter) return mockTransporter;

  const provider = getEmailTransportProvider();
  const timeoutMs = getEmailTimeoutMs();

  if (provider === "BREVO") {
    const apiKey = process.env.BREVO_API_KEY.trim();
    const key = `BREVO:${apiKey.length}:${apiKey.slice(-4)}:${timeoutMs}`;
    if (transporter && cachedTransportKey === key) return transporter;
    cachedTransportKey = key;
    transporter = createBrevoTransporter(apiKey, timeoutMs);
    return transporter;
  }

  if (provider === "SMTP") {
    const host = process.env.SMTP_HOST.trim();
    const port = Number(process.env.SMTP_PORT) || 587;
    const user = process.env.SMTP_USER.trim();
    const pass = process.env.SMTP_PASS ? process.env.SMTP_PASS.replace(/\s+/g, "") : "";
    const key = `SMTP:${host}:${port}:${user}:${timeoutMs}`;
    if (transporter && cachedTransportKey === key) return transporter;

    cachedTransportKey = key;
    transporter = {
      provider: "SMTP",
      // Scope each SMTP transport instance per send so timing-out one call safely closes only its resources
      // without interrupting unrelated concurrent sends.
      sendMail: async (mailOpts) => {
        if (isSyntheticEmailAddress(mailOpts?.to)) {
          const synthErr = new Error("SMTP permanent rejection: synthetic test recipient address blocked");
          synthErr.status = 400;
          synthErr.permanent = true;
          synthErr.category = "PERMANENT_REJECTION";
          throw synthErr;
        }
        const perSendSmtp = nodemailer.createTransport({
          host,
          port,
          connectionTimeout: timeoutMs,
          greetingTimeout: Math.min(timeoutMs, 5000),
          socketTimeout: timeoutMs,
          dnsTimeout: Math.min(timeoutMs, 5000),
          auth: { user, pass },
        });
        return withEmailTimeout(
          () => perSendSmtp.sendMail(mailOpts),
          timeoutMs,
          () => perSendSmtp.close?.()
        );
      },
    };
    return transporter;
  }

  cachedTransportKey = "UNCONFIGURED";
  // Dev fallback when no email transport credentials are configured.
  transporter = {
    provider: "UNCONFIGURED",
    sendMail: async () => ({ messageId: "dev-" + Date.now() }),
  };
  return transporter;
}

/**
 * Dispatches an email, records an EmailLog row, and returns structured status
 * distinguishing configured-transport acceptance (never inbox receipt) from
 * dev unconfigured fallback, retry queue, permanent rejection, or timeout.
 */
export async function sendEmailDetailed({ to, subject, text, body, type, appointmentId = null }) {
  const contentText = text !== undefined ? text : body;
  const provider = getEmailTransportProvider();
  const configured = provider !== "UNCONFIGURED";
  const t = getTransporter();

  let log;
  try {
    log = await prisma.emailLog.create({
      data: {
        toEmail: to,
        subject,
        body: contentText,
        type,
        status: "RETRYING",
        attempts: 1,
        appointmentId,
      },
    });
  } catch (createErr) {
    console.error("[email] failed to create EmailLog:", sanitizeEmailErrorMessage(createErr.message));
    return {
      ok: false,
      status: "FAILED",
      transportAccepted: false,
      queuedForRetry: false,
      provider,
      logId: null,
      error: sanitizeEmailErrorMessage(createErr.message),
    };
  }

  if ((provider === "BREVO" || provider === "SMTP") && isSyntheticEmailAddress(to)) {
    const safeMsg = "Skipped external dispatch to synthetic test recipient address";
    await prisma.emailLog.update({
      where: { id: log.id },
      data: { status: "EXPIRED", lastError: safeMsg },
    });
    return {
      ok: false,
      status: "FAILED",
      transportAccepted: false,
      queuedForRetry: false,
      retryable: false,
      failureCategory: "PERMANENT_REJECTION",
      provider,
      logId: log.id,
      error: safeMsg,
    };
  }

  try {
    const info = await t.sendMail({ from: process.env.EMAIL_FROM, to, subject, text: contentText });
    await prisma.emailLog.update({ where: { id: log.id }, data: { status: "SENT" } });
    if (!configured) {
      return {
        ok: true,
        status: "UNCONFIGURED",
        transportAccepted: false,
        queuedForRetry: false,
        provider,
        logId: log.id,
      };
    }
    return {
      ok: true,
      status: "ACCEPTED",
      transportAccepted: true,
      queuedForRetry: false,
      provider,
      messageId: info?.messageId || null,
      logId: log.id,
    };
  } catch (err) {
    const classification = classifyEmailError(err, provider);
    const safeError = formatStoredFailureError(classification, sanitizeEmailErrorMessage(err.message));
    await prisma.emailLog.update({
      where: { id: log.id },
      data: { status: "FAILED", lastError: safeError },
    });
    console.error(`[email] send failed [provider=${provider}, category=${classification.category}]:`, safeError);

    if (!classification.retryable) {
      return {
        ok: false,
        status: "FAILED",
        transportAccepted: false,
        queuedForRetry: false,
        retryable: false,
        failureCategory: classification.category,
        provider,
        logId: log.id,
        error: safeError,
      };
    }

    return {
      ok: false,
      status: "QUEUED_FOR_RETRY",
      transportAccepted: false,
      queuedForRetry: true,
      retryable: true,
      failureCategory: classification.category,
      provider,
      logId: log.id,
      error: safeError,
    };
  }
}

/**
 * Boolean-returning wrapper preserving existing callers.
 */
export async function sendEmail(opts) {
  const result = await sendEmailDetailed(opts);
  return Boolean(result.ok);
}

async function resolveRetryExpirationReason(log, now, provider, maxStalenessMs) {
  if ((provider === "BREVO" || provider === "SMTP") && isSyntheticEmailAddress(log.toEmail)) {
    return "Synthetic test recipient address";
  }

  if (log.type === "EMAIL_VERIFICATION") {
    const logAgeMs = now.getTime() - new Date(log.createdAt).getTime();
    if (logAgeMs > EMAIL_VERIFICATION_MAX_AGE_MS) {
      return "Verification email exceeded 24h validity window";
    }

    const embeddedToken = extractVerificationTokenFromBody(log.body);
    if (!embeddedToken) {
      return "Verification email missing valid verification token";
    }

    const tokenRecord = await prisma.emailVerificationToken.findUnique({
      where: { token: embeddedToken },
      select: {
        used: true,
        expiresAt: true,
        user: { select: { email: true, isEmailVerified: true } },
      },
    });

    const normalizedLogEmail = String(log.toEmail || "").trim().toLowerCase();
    const tokenOwnerEmail = String(tokenRecord?.user?.email || "").trim().toLowerCase();
    if (
      !tokenRecord ||
      !tokenRecord.user ||
      tokenOwnerEmail !== normalizedLogEmail ||
      tokenRecord.user.isEmailVerified ||
      tokenRecord.used ||
      new Date(tokenRecord.expiresAt).getTime() <= now.getTime()
    ) {
      return "Verification token invalid, superseded, expired, or account already verified";
    }
  }

  if (log.type === "REMINDER") {
    const logAgeMs = now.getTime() - new Date(log.createdAt).getTime();
    if (logAgeMs > maxStalenessMs) {
      return "Medication reminder retry exceeded staleness window";
    }

    if (log.appointment) {
      if (log.appointment.status !== "COMPLETED") {
        return "Linked appointment is no longer completed";
      }
      const rxList = parsePrescriptionArray(log.appointment.prescription);
      if (rxList.length > 0) {
        const earliestReminder = log.appointment.medicationReminders?.[0]?.createdAt || null;
        const anyActive = rxList.some(
          (item) =>
            classifyMedicationRegimen({
              item,
              appointment: log.appointment,
              earliestReminderCreatedAt: earliestReminder,
              now,
            }).status === "ACTIVE"
        );
        if (!anyActive) {
          return "Prescribed medication period has ended";
        }
      }
    }
  }

  if (log.type === "APPOINTMENT_REMINDER" && log.appointment) {
    if (log.appointment.status !== "BOOKED" || new Date(log.appointment.slotStart).getTime() <= now.getTime()) {
      return "Appointment already passed or cancelled";
    }
  }

  if (log.type === "BOOKING_CONFIRMATION" && log.appointment) {
    if (log.appointment.status !== "BOOKED" || new Date(log.appointment.slotStart).getTime() <= now.getTime()) {
      return "Appointment already passed or is no longer booked";
    }
  }

  if (log.type === "CONSULTATION_COMPLETED" && log.appointment && log.appointment.status !== "COMPLETED") {
    return "Appointment is not completed";
  }

  if (
    (log.type === "CANCELLATION" || log.type === "LEAVE_CANCELLATION") &&
    log.appointment &&
    !["CANCELLED", "CANCELLED_BY_LEAVE"].includes(log.appointment.status)
  ) {
    return "Appointment is no longer cancelled";
  }

  return null;
}

/**
 * Retries FAILED email logs with atomic claim transitions so concurrent workers
 * cannot process the same FAILED row simultaneously.
 *
 * Schema-preserving limitation: EmailLog currently stores only `createdAt` (no
 * `updatedAt` or retry claim lease timestamp). Without an explicit claim timestamp,
 * attempting to auto-recover `RETRYING` rows risks reclaiming an in-flight SMTP
 * send after slow transport handoff or clock skew, so stuck `RETRYING` recovery
 * is intentionally disabled until a future schema migration adds a lease timestamp.
 */
export async function retryFailedEmails() {
  const now = new Date();

  const failed = await prisma.emailLog.findMany({
    where: {
      status: "FAILED",
      attempts: { lt: MAX_EMAIL_RETRY_ATTEMPTS },
      OR: [
        { lastError: null },
        {
          NOT: [
            { lastError: { contains: "permanent rejection", mode: "insensitive" } },
            { lastError: { contains: "delivery outcome uncertain", mode: "insensitive" } },
            { lastError: { contains: "synthetic test", mode: "insensitive" } },
          ],
        },
      ],
    },
    include: {
      appointment: {
        select: {
          id: true,
          status: true,
          slotStart: true,
          updatedAt: true,
          createdAt: true,
          prescription: true,
          medicationReminders: {
            select: { createdAt: true },
            orderBy: { createdAt: "asc" },
            take: 1,
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
    take: 25,
  });

  const maxStalenessMs = getMedicationReminderStalenessMs();
  const provider = getEmailTransportProvider();
  const t = getTransporter();
  for (const log of failed) {
    if (isNonRetryableStoredError(log.lastError)) {
      continue;
    }

    const preClaimExpiredReason = await resolveRetryExpirationReason(log, new Date(), provider, maxStalenessMs);
    if (preClaimExpiredReason) {
      await prisma.emailLog.updateMany({
        where: { id: log.id, status: "FAILED" },
        data: { status: "EXPIRED", lastError: `Skipped retry: ${preClaimExpiredReason}` },
      });
      continue;
    }

    // Atomically claim the FAILED entry before calling external transport
    const claim = await prisma.emailLog.updateMany({
      where: { id: log.id, status: "FAILED", attempts: { lt: MAX_EMAIL_RETRY_ATTEMPTS } },
      data: {
        status: "RETRYING",
        attempts: { increment: 1 },
      },
    });
    if (claim.count === 0) {
      continue; // Already claimed by another worker
    }

    // Revalidate eligibility immediately prior to dispatch in case token/appointment state changed mid-flight.
    const postClaimExpiredReason = await resolveRetryExpirationReason(log, new Date(), provider, maxStalenessMs);
    if (postClaimExpiredReason) {
      await prisma.emailLog.updateMany({
        where: { id: log.id, status: "RETRYING" },
        data: { status: "EXPIRED", lastError: `Skipped retry: ${postClaimExpiredReason}` },
      });
      continue;
    }

    try {
      await t.sendMail({
        from: process.env.EMAIL_FROM,
        to: log.toEmail,
        subject: log.subject || `[Retry] Clinic notification (${log.type})`,
        text: log.body || "This is a retried notification from the clinic system. Please check your appointment dashboard for details.",
      });
      await prisma.emailLog.updateMany({
        where: { id: log.id, status: "RETRYING" },
        data: { status: "SENT" },
      });
    } catch (err) {
      const classification = classifyEmailError(err, provider);
      const safeError = formatStoredFailureError(classification, sanitizeEmailErrorMessage(err.message));
      await prisma.emailLog.updateMany({
        where: { id: log.id, status: "RETRYING" },
        data: { status: "FAILED", lastError: safeError },
      });
    }
  }
}
