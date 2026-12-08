import cron from "node-cron";
import prisma from "../utils/db.js";
import {
  sendEmail,
  retryFailedEmails,
  getTransporter,
  getEmailTransportProvider,
  isSyntheticEmailAddress,
} from "../services/email.js";
import { formatDoctorDisplayName } from "../utils/formatters.js";
import { createNotificationOnce, NotificationType } from "../services/notifications.js";
import { formatClinicDateTime } from "../utils/timezone.js";
import {
  getMedicationReminderStalenessMs,
  shouldDispatchMedicationReminder,
} from "../utils/medications.js";

let scheduledTask = null;
let isRunningBackgroundJobs = false;

/**
 * Every 5 minutes: send any due, unsent medication reminders, 24-hour appointment
 * reminders, and retry any emails that previously failed.
 */
export function startBackgroundJobs() {
  if (scheduledTask) return;
  scheduledTask = cron.schedule("*/5 * * * *", async () => {
    if (isRunningBackgroundJobs) {
      console.warn("[jobs] skipping overlapping background job run");
      return;
    }
    isRunningBackgroundJobs = true;
    try {
      await sendDueMedicationReminders();
      await sendDueAppointmentReminders();
      await retryFailedEmails();
    } finally {
      isRunningBackgroundJobs = false;
    }
  });
  console.log("[jobs] background jobs scheduled (every 5 min)");
}

export function stopBackgroundJobs() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
    console.log("[jobs] background jobs stopped");
  }
}

export async function sendDueMedicationReminders() {
  const now = new Date();
  const maxStalenessMs = getMedicationReminderStalenessMs();
  const staleCutoff = new Date(now.getTime() - maxStalenessMs);

  // Only inspect unsent reminders within the active staleness window (never mark stale/expired rows sent: true)
  const due = await prisma.medicationReminder.findMany({
    where: {
      sent: false,
      scheduledAt: {
        gt: staleCutoff,
        lte: now,
      },
    },
    include: { appointment: { include: { patient: true } } },
  });

  for (const reminder of due) {
    if (!reminder.appointment?.patient?.email) continue;

    const eligibility = shouldDispatchMedicationReminder({
      reminder,
      appointment: reminder.appointment,
      now,
      maxStalenessMs,
    });
    if (!eligibility.allowed) {
      // Leave sent: false so expired/stale reminders are neither dispatched nor falsely recorded as delivered
      continue;
    }

    // Atomically claim this reminder to ensure idempotency under concurrent/repeated executions
    const claimed = await prisma.medicationReminder.updateMany({
      where: { id: reminder.id, sent: false },
      data: { sent: true },
    });

    if (claimed.count === 0) {
      // Already claimed or processed by another execution
      continue;
    }

    await sendEmail({
      to: reminder.appointment.patient.email,
      subject: "Medication Reminder",
      text: `Reminder: take ${reminder.drugName} (${reminder.dose}) now.`,
      type: "REMINDER",
      appointmentId: reminder.appointmentId,
    });

    // In-app Notification
    if (reminder.appointment?.patientId) {
      try {
        await createNotificationOnce({
          recipientId: reminder.appointment.patientId,
          type: NotificationType.MEDICATION_REMINDER,
          title: "Medication Reminder",
          message: `It is time to take ${reminder.drugName} (${reminder.dose}).`,
          relatedEntityId: reminder.id,
          relatedEntityType: "MEDICATION_REMINDER",
          actionUrl: "/patient/medications",
          idempotencyKey: `med_reminder:${reminder.id}:${reminder.appointment.patientId}`,
        });
      } catch (notifErr) {
        console.error("[reminders] In-app medication reminder notification failed (non-blocking):", notifErr.message);
      }
    }
  }
}

/**
 * Sends 24-hour advance email reminders for upcoming BOOKED appointments.
 * Targets a narrow ~24h window (23h55m to 24h05m) appropriate for a 5-minute cron.
 * Ensures DB-level uniqueness via EmailLog.idempotencyKey unique constraint.
 * Skips past, cancelled, and completed appointments.
 */
export async function sendDueAppointmentReminders() {
  const now = Date.now();
  // Narrow window around the 24-hour mark (23h 55m to 24h 05m from now)
  const minSlotStart = new Date(now + (23 * 60 + 55) * 60 * 1000);
  const maxSlotStart = new Date(now + (24 * 60 + 5) * 60 * 1000);

  const upcoming = await prisma.appointment.findMany({
    where: {
      status: "BOOKED",
      slotStart: {
        gte: minSlotStart,
        lte: maxSlotStart,
      },
    },
    include: {
      patient: true,
      doctor: { include: { user: true } },
    },
  });

  const provider = getEmailTransportProvider();
  const t = getTransporter();

  for (const appt of upcoming) {
    if (!appt.patient?.email) continue;

    let claimedLog = null;
    const when = formatClinicDateTime(appt.slotStart);
    const doctorDisplayName = formatDoctorDisplayName(appt.doctor.user.name);
    const subject = "Upcoming Appointment Reminder (24 Hours)";
    const text = `Reminder: You have an upcoming appointment with ${doctorDisplayName} on ${when}. Please arrive 10 minutes early.`;

    try {
      claimedLog = await prisma.emailLog.create({
        data: {
          toEmail: appt.patient.email,
          subject,
          body: text,
          type: "APPOINTMENT_REMINDER",
          status: "RETRYING",
          attempts: 1,
          idempotencyKey: `APPOINTMENT_REMINDER:${appt.id}`,
          appointmentId: appt.id,
        },
      });
    } catch (err) {
      if (err.code === "P2002") {
        // Unique constraint violation: already created for this appointment
        continue;
      }
      console.error("[reminders] Failed to reserve appointment reminder log:", err.message);
      continue;
    }

    if (!claimedLog) continue;

    if ((provider === "BREVO" || provider === "SMTP") && isSyntheticEmailAddress(appt.patient.email)) {
      await prisma.emailLog.update({
        where: { id: claimedLog.id },
        data: { status: "EXPIRED", lastError: "Skipped external dispatch to synthetic test recipient address" },
      });
      continue;
    }

    try {
      await t.sendMail({
        from: process.env.EMAIL_FROM,
        to: claimedLog.toEmail,
        subject: claimedLog.subject,
        text: claimedLog.body,
      });
      await prisma.emailLog.update({
        where: { id: claimedLog.id },
        data: { status: "SENT" },
      });
    } catch (err) {
      await prisma.emailLog.update({
        where: { id: claimedLog.id },
        data: { status: "FAILED", lastError: err.message },
      });
    }
  }
}
