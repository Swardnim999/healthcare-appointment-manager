import "dotenv/config";
import { PrismaClient } from "@prisma/client";

/**
 * Resolves the database connection URL based on the runtime environment.
 * 
 * - In test mode (NODE_ENV === "test"), it resolves to TEST_DATABASE_URL if set,
 *   or automatically appends `schema=vitalis_test` to DATABASE_URL to guarantee
 *   100% isolation from the production public schema.
 * - In production/development mode, it returns the standard DATABASE_URL.
 */
export function getDatabaseUrl() {
  const isTest = process.env.NODE_ENV === "test";

  if (isTest) {
    if (process.env.TEST_DATABASE_URL) {
      return process.env.TEST_DATABASE_URL;
    }
    if (process.env.DATABASE_URL) {
      const url = new URL(process.env.DATABASE_URL);
      url.searchParams.set("schema", "vitalis_test");
      return url.toString();
    }
  }

  return process.env.DATABASE_URL;
}

/**
 * Creates and configures the PrismaClient instance with strict production guards.
 */
export function createPrismaClient(explicitUrl = null) {
  const dbUrl = explicitUrl || getDatabaseUrl();
  const isTest = process.env.NODE_ENV === "test";

  // Strict Fail-Safe Guard: If running in test mode, block connection to the public production schema
  if (isTest && dbUrl) {
    const urlObj = new URL(dbUrl);
    const schema = urlObj.searchParams.get("schema");
    if (!schema || schema === "public") {
      throw new Error(
        "CRITICAL SECURITY GUARD: Automated tests are strictly prohibited from connecting to or mutating the production public schema! Ensure schema=vitalis_test or TEST_DATABASE_URL with isolated schema is active."
      );
    }
  }

  if (dbUrl) {
    return new PrismaClient({
      datasources: {
        db: {
          url: dbUrl,
        },
      },
    });
  }

  return new PrismaClient();
}

// Single shared Prisma instance across the app (lazily resolved to guarantee
// that environment configuration and test isolation modes are respected).
let clientInstance = null;

function getClient() {
  if (!clientInstance) {
    clientInstance = createPrismaClient();
  }
  return clientInstance;
}

const prisma = new Proxy(
  {},
  {
    get(_target, prop) {
      const client = getClient();
      const val = client[prop];
      if (typeof val === "function") {
        return val.bind(client);
      }
      return val;
    },
  }
);

export default prisma;
