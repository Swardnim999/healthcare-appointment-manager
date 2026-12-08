import "dotenv/config";
import { getClinicTimezone, isValidTimeZone } from "../utils/timezone.js";
import { getGeminiModel } from "../services/llm.js";
import { getEmailTransportProvider, isEmailTransportConfigured } from "../services/email.js";

/**
 * Validates production environment variables at startup.
 * Guarantees zero secret exposure in error messages.
 */
export function validateEnv() {
  const isProduction = process.env.NODE_ENV === "production";
  const errors = [];

  // Required in all environments (with dev fallbacks)
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl && isProduction) {
    errors.push("DATABASE_URL is required in production");
  }

  const jwtSecret = process.env.JWT_SECRET;
  if (isProduction) {
    if (!jwtSecret) {
      errors.push("JWT_SECRET is required in production");
    } else if (jwtSecret.length < 32) {
      errors.push("JWT_SECRET must be at least 32 characters in production");
    }
  }

  // In production, validate frontend origin
  const frontendUrl = process.env.FRONTEND_URL;
  if (isProduction && !frontendUrl) {
    errors.push("FRONTEND_URL is required in production for CORS security");
  }

  // Validate CLINIC_TIMEZONE if explicitly configured
  const rawClinicTz = process.env.CLINIC_TIMEZONE?.trim();
  if (rawClinicTz && !isValidTimeZone(rawClinicTz)) {
    errors.push(`CLINIC_TIMEZONE '${rawClinicTz}' is not a valid IANA timezone`);
  }

  // Report validation outcome
  if (errors.length > 0) {
    const errorSummary = `Configuration Validation Failed (${errors.length} error${errors.length > 1 ? "s" : ""}):\n - ${errors.join("\n - ")}`;
    if (isProduction) {
      console.error(`[config] CRITICAL: ${errorSummary}`);
      throw new Error(errorSummary);
    } else {
      console.warn(`[config] WARNING: ${errorSummary}`);
    }
  }

  return {
    isProduction,
    nodeEnv: process.env.NODE_ENV || "development",
    port: Number(process.env.PORT) || 5000,
    databaseConfigured: Boolean(process.env.DATABASE_URL),
    jwtConfigured: Boolean(process.env.JWT_SECRET),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    geminiModel: getGeminiModel(),
    emailConfigured: isEmailTransportConfigured(),
    emailProvider: getEmailTransportProvider(),
    googleOAuthConfigured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    clinicTimezone: getClinicTimezone(),
  };
}

export function getSanitizedConfig() {
  return {
    nodeEnv: process.env.NODE_ENV || "development",
    port: Number(process.env.PORT) || 5000,
    databaseConfigured: Boolean(process.env.DATABASE_URL),
    jwtConfigured: Boolean(process.env.JWT_SECRET),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    geminiModel: getGeminiModel(),
    emailConfigured: isEmailTransportConfigured(),
    emailProvider: getEmailTransportProvider(),
    googleOAuthConfigured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    clinicTimezone: getClinicTimezone(),
  };
}
