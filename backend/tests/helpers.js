process.env.NODE_ENV = 'test';
import 'dotenv/config';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import app from '../src/app.js';
import prisma, { getDatabaseUrl } from '../src/utils/db.js';
import { setGeminiClientMock } from '../src/services/llm.js';
import { setEmailTransportMock } from '../src/services/email.js';

export const standardGeminiMock = {
  models: {
    generateContent: async ({ contents }) => {
      const userPrompt = String(contents || "");
      if (userPrompt.includes("Clinical notes") || userPrompt.includes("Convert these doctor-recorded")) {
        return {
          text: () => JSON.stringify({
            summary: "Your doctor completed your clinical evaluation. Please review your medication plan and instructions.",
            medicationSchedule: [],
            followUpSteps: ["Contact the clinic if symptoms persist or worsen."],
          }),
        };
      }
      return {
        text: () => JSON.stringify({
          urgency: "MEDIUM",
          chiefComplaint: userPrompt.replace(/^.*Patient Symptoms:\s*/is, "").trim().slice(0, 80) || "Symptoms reviewed",
          suggestedQuestions: [
            "When did symptoms start?",
            "Any prior history of these symptoms?",
            "Are you taking any medications?",
          ],
        }),
      };
    },
  },
};

// Global default mocks for tests
setGeminiClientMock(standardGeminiMock);
setEmailTransportMock({ sendMail: async () => ({ messageId: 'test-mock-mail-id' }) });

export const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-jwt-key-change-in-production';

const CLINIC_TIMEZONE = process.env.CLINIC_TIMEZONE || 'Asia/Kolkata';

/**
 * Returns a future YYYY-MM-DD date string in the clinic timezone matching
 * `targetWeekday` (0=Sun..6=Sat), at least `minDaysAhead` days from today.
 */
export function getFutureClinicDateStr(targetWeekday = 1, minDaysAhead = 7) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const todayStr = fmt.format(new Date());
  const [y, m, d] = todayStr.split('-').map(Number);
  const cursor = new Date(Date.UTC(y, m - 1, d + minDaysAhead));
  while (cursor.getUTCDay() !== targetWeekday) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return cursor.toISOString().slice(0, 10);
}

export async function startTestServer() {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const baseUrl = `http://127.0.0.1:${port}/api`;
      resolve({
        server,
        baseUrl,
        close: () => new Promise((res) => server.close(res)),
      });
    });
  });
}

export function createToken(payload) {
  return jwt.sign(payload, JWT_SECRET);
}

export async function getTestFixtures() {
  const adminPass = bcrypt.hashSync('Admin@123', 10);
  const docPass = bcrypt.hashSync('Doctor@123', 10);
  const patientPass = bcrypt.hashSync('Patient@123', 10);

  const admin = await prisma.user.upsert({
    where: { email: 'admin@clinic.test' },
    update: { role: 'ADMIN', isEmailVerified: true, passwordHash: adminPass },
    create: { name: 'Clinic Admin', email: 'admin@clinic.test', passwordHash: adminPass, role: 'ADMIN', isEmailVerified: true },
  });

  const doctorUser = await prisma.user.upsert({
    where: { email: 'dr.rao@clinic.test' },
    update: { role: 'DOCTOR', isEmailVerified: true, passwordHash: docPass },
    create: { name: 'Dr. Anjali Rao', email: 'dr.rao@clinic.test', passwordHash: docPass, role: 'DOCTOR', isEmailVerified: true },
  });

  const doctor = await prisma.doctorProfile.upsert({
    where: { userId: doctorUser.id },
    update: {},
    create: {
      userId: doctorUser.id,
      specialization: 'General Medicine',
      slotDurationMin: 30,
      workingHours: JSON.stringify({
        mon: ['09:00', '13:00'],
        tue: ['09:00', '13:00'],
        wed: ['09:00', '13:00'],
        thu: ['09:00', '13:00'],
        fri: ['09:00', '13:00'],
      }),
    },
    include: { user: true },
  });

  const doctorUser2 = await prisma.user.upsert({
    where: { email: 'dr.second@clinic.test' },
    update: { role: 'DOCTOR', isEmailVerified: true, passwordHash: docPass },
    create: { name: 'Dr. Second Doctor', email: 'dr.second@clinic.test', passwordHash: docPass, role: 'DOCTOR', isEmailVerified: true },
  });

  const doctor2 = await prisma.doctorProfile.upsert({
    where: { userId: doctorUser2.id },
    update: {},
    create: {
      userId: doctorUser2.id,
      specialization: 'Cardiology',
      slotDurationMin: 30,
      workingHours: JSON.stringify({
        mon: ['10:00', '14:00'],
        tue: ['10:00', '14:00'],
      }),
    },
    include: { user: true },
  });

  const patient1 = await prisma.user.upsert({
    where: { email: 'patient@clinic.test' },
    update: { role: 'PATIENT', isEmailVerified: true, passwordHash: patientPass },
    create: { name: 'Test Patient One', email: 'patient@clinic.test', passwordHash: patientPass, role: 'PATIENT', isEmailVerified: true },
  });

  const patient2 = await prisma.user.upsert({
    where: { email: 'patient2@clinic.test' },
    update: { role: 'PATIENT', isEmailVerified: true, passwordHash: patientPass },
    create: { name: 'Test Patient Two', email: 'patient2@clinic.test', passwordHash: patientPass, role: 'PATIENT', isEmailVerified: true },
  });

  return {
    admin: { ...admin, token: createToken({ id: admin.id, role: admin.role, email: admin.email, name: admin.name }) },
    doctor: { ...doctor, token: createToken({ id: doctor.user.id, role: 'DOCTOR', email: doctor.user.email, name: doctor.user.name }) },
    doctor2: { ...doctor2, token: createToken({ id: doctor2.user.id, role: 'DOCTOR', email: doctor2.user.email, name: doctor2.user.name }) },
    patient1: { ...patient1, token: createToken({ id: patient1.id, role: 'PATIENT', email: patient1.email, name: patient1.name }) },
    patient2: { ...patient2, token: createToken({ id: patient2.id, role: 'PATIENT', email: patient2.email, name: patient2.name }) },
  };
}

export async function resetDatabase() {
  const activeUrl = getDatabaseUrl();
  if (activeUrl) {
    const urlObj = new URL(activeUrl);
    const schema = urlObj.searchParams.get("schema");
    if (!schema || schema === "public") {
      throw new Error(
        "CRITICAL SECURITY GUARD: resetDatabase() aborted because the database connection is pointing to the production public schema!"
      );
    }
  }

  await prisma.auditLog.deleteMany({});
  await prisma.notification.deleteMany({});
  await prisma.emailLog.deleteMany({});
  await prisma.medicationReminder.deleteMany({});
  await prisma.oAuthState.deleteMany({});
  await prisma.googleToken.deleteMany({});
  await prisma.doctorLeave.deleteMany({});
  await prisma.doctorLeaveRequest.deleteMany({});
  await prisma.emailVerificationToken.deleteMany({});
  await prisma.appointment.deleteMany({});

  const doctorUser = await prisma.user.findUnique({ where: { email: 'dr.rao@clinic.test' } });
  if (doctorUser) {
    await prisma.doctorProfile.updateMany({
      where: { userId: doctorUser.id },
      data: {
        slotDurationMin: 30,
        workingHours: JSON.stringify({
          mon: ['09:00', '13:00'],
          tue: ['09:00', '13:00'],
          wed: ['09:00', '13:00'],
          thu: ['09:00', '13:00'],
          fri: ['09:00', '13:00'],
        }),
      },
    });
  }
  setGeminiClientMock(standardGeminiMock);
  setEmailTransportMock({ sendMail: async () => ({ messageId: 'test-mock-mail-id' }) });
}
