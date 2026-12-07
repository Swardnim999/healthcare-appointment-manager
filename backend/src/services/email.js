import nodemailer from "nodemailer";
import prisma from "../utils/db.js";
import {
  classifyMedicationRegimen,
  getMedicationReminderStalenessMs,
  parsePrescriptionArray,
} from "../utils/medications.js";

let transporter = null;
let mockTransporter = null;

export const MAX_EMAIL_RETRY_ATTEMPTS = 5;

export function setEmailTransportMock(mock) {
  mockTransporter = mock;
}

export function getEmailTransportMock() {
  return mockTransporter;
}

export function isEmailTransportConfigured() {
  return Boolean(mockTransporter || (process.env.SMTP_HOST && process.env.SMTP_USER));
}

export function getTransporter() {
  if (mockTransporter) return mockTransporter;
  if (transporter) return transporter;

  if (process.env.SMTP_HOST && process.env.SMTP_USER) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS ? process.env.SMTP_PASS.replace(/\s+/g, "") : "",
      },
    });
  } else {
    // Dev fallback when SMTP credentials are absent.
    transporter = {
      sendMail: async () => {
        return { messageId: "dev-" + Date.now() };
      },
    };
  }
  return transporter;
}

/**
 * Dispatches an email, records an EmailLog row, and returns structured status
 * distinguishing configured-transport acceptance from dev fallback, retry queue, or failure.
 */
export async function sendEmailDetailed({ to, subject, text, body, type, appointmentId = null }) {
  const contentText = text !== undefined ? text : body;
  const configured = isEmailTransportConfigured();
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
    console.error(`[email] failed to create EmailLog for ${to}:`, createErr.message);
    return {
      ok: false,
      status: "FAILED",
      transportAccepted: false,
      queuedForRetry: false,
      logId: null,
      error: createErr.message,
    };
  }

  try {
    await t.sendMail({ from: process.env.EMAIL_FROM, to, subject, text: contentText });
    await prisma.emailLog.update({ where: { id: log.id }, data: { status: "SENT" } });
    if (!configured) {
      return {
        ok: true,
        status: "UNCONFIGURED",
        transportAccepted: false,
        queuedForRetry: false,
        logId: log.id,
      };
    }
    return {
      ok: true,
      status: "ACCEPTED",
      transportAccepted: true,
      queuedForRetry: false,
      logId: log.id,
    };
  } catch (err) {
    await prisma.emailLog.update({
      where: { id: log.id },
      data: { status: "FAILED", lastError: err.message },
    });
    console.error(`[email] send failed to ${to}:`, err.message);
    return {
      ok: false,
      status: "QUEUED_FOR_RETRY",
      transportAccepted: false,
      queuedForRetry: true,
      logId: log.id,
      error: err.message,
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
    where: { status: "FAILED", attempts: { lt: MAX_EMAIL_RETRY_ATTEMPTS } },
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
  });

  const maxStalenessMs = getMedicationReminderStalenessMs();
  const t = getTransporter();
  for (const log of failed) {
    if (log.type === "REMINDER") {
      const logAgeMs = now.getTime() - new Date(log.createdAt).getTime();
      let expiredReason = logAgeMs > maxStalenessMs ? "Medication reminder retry exceeded staleness window" : null;

      if (!expiredReason && log.appointment) {
        if (log.appointment.status !== "COMPLETED") {
          expiredReason = "Linked appointment is no longer completed";
        } else {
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
              expiredReason = "Prescribed medication period has ended";
            }
          }
        }
      }

      if (expiredReason) {
        await prisma.emailLog.updateMany({
          where: { id: log.id, status: "FAILED" },
          data: { status: "EXPIRED", lastError: `Skipped retry: ${expiredReason}` },
        });
        continue;
      }
    }

    if (log.type === "APPOINTMENT_REMINDER" && log.appointment) {
      if (log.appointment.status !== "BOOKED" || new Date(log.appointment.slotStart).getTime() <= now.getTime()) {
        await prisma.emailLog.updateMany({
          where: { id: log.id, status: "FAILED" },
          data: { status: "EXPIRED", lastError: "Skipped retry: appointment already passed or cancelled" },
        });
        continue;
      }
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
      await prisma.emailLog.updateMany({
        where: { id: log.id, status: "RETRYING" },
        data: { status: "FAILED", lastError: err.message },
      });
    }
  }
}
