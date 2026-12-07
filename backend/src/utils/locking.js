import { Prisma } from "@prisma/client";
import prisma, { getDatabaseUrl } from "./db.js";

const VALID_PG_IDENTIFIER_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function getActiveSchemaIdentifier() {
  const dbUrl = getDatabaseUrl();
  if (!dbUrl) return "public";
  let schema = "public";
  try {
    const parsed = new URL(dbUrl);
    schema = parsed.searchParams.get("schema") || "public";
  } catch {
    return "public";
  }
  if (!VALID_PG_IDENTIFIER_REGEX.test(schema)) {
    throw new Error(`Unsafe PostgreSQL schema identifier: ${schema}`);
  }
  return schema;
}

export function isTransientLockError(err) {
  if (!err) return false;
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2034") return true;
    const pgCode = err.meta?.code;
    if (pgCode === "40P01" || pgCode === "55P03" || pgCode === "40001") return true;
  }
  const pgCode = err.code || err.meta?.code;
  if (pgCode === "40P01" || pgCode === "55P03" || pgCode === "40001") return true;
  const msg = String(err.message || "").toLowerCase();
  return (
    msg.includes("deadlock detected") ||
    msg.includes("write conflict") ||
    msg.includes("could not serialize access") ||
    msg.includes("lock timeout")
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a callback inside a Prisma transaction after acquiring row-level
 * PostgreSQL locks (`SELECT ... FOR UPDATE`) on all participating DoctorProfile
 * records in deterministic sorted order (preventing ABBA deadlocks).
 *
 * Callers must keep transactions short and never invoke external side effects
 * (Gemini, SMTP, Google Calendar) inside `callback`, so bounded retries on
 * transient concurrency errors cannot duplicate external actions.
 */
export async function withDoctorLockTransaction(doctorIds, callback, options = {}) {
  const orderedDoctorIds = [
    ...new Set(
      (Array.isArray(doctorIds) ? doctorIds : [doctorIds])
        .filter((id) => typeof id === "string" && id.trim().length > 0)
    ),
  ].sort();

  if (orderedDoctorIds.length === 0) {
    throw new Error("At least one doctorId is required to acquire a scheduling lock");
  }

  const maxRetries = Number.isInteger(options.maxRetries) ? options.maxRetries : 3;
  const timeout = Number.isInteger(options.timeout) ? options.timeout : 15000;
  const maxWait = Number.isInteger(options.maxWait) ? options.maxWait : 5000;
  const schema = getActiveSchemaIdentifier();
  const doctorTableSql = Prisma.raw(`"${schema}"."DoctorProfile"`);

  let attempt = 0;
  while (true) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const lockedDoctorIds = [];
          for (const doctorId of orderedDoctorIds) {
            const rows = await tx.$queryRaw(
              Prisma.sql`SELECT "id" FROM ${doctorTableSql} WHERE "id" = ${doctorId} FOR UPDATE`
            );
            if (!rows || rows.length === 0) {
              const notFound = new Error("DOCTOR_NOT_FOUND");
              notFound.doctorId = doctorId;
              throw notFound;
            }
            lockedDoctorIds.push(doctorId);
          }

          return callback(tx, lockedDoctorIds);
        },
        { timeout, maxWait }
      );
    } catch (err) {
      if (attempt < maxRetries && isTransientLockError(err)) {
        attempt++;
        const backoffMs = 20 + Math.floor(Math.random() * 40);
        await sleep(backoffMs);
        continue;
      }
      throw err;
    }
  }
}
