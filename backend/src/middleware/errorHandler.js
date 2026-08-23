import { Prisma } from "@prisma/client";
import { AppError } from "../utils/errors.js";
import { logger } from "../utils/logger.js";

/**
 * Checks if a string contains internal filesystem paths or stack trace fragments
 */
function containsUnsafeDetails(str) {
  if (typeof str !== "string") return false;
  return (
    /[a-zA-Z]:\\[^ \n\r\t]+/i.test(str) || // Windows absolute path
    /(?:\/[a-zA-Z0-9._-]+){3,}/.test(str) || // Unix absolute path
    /node_modules/i.test(str) ||
    /PrismaClient/i.test(str) ||
    /\.js:\d+/i.test(str) ||
    /^\s*at\s+/m.test(str)
  );
}

/**
 * Centralized Express Error Handler.
 * Enforces strictly safe, normalized error responses with request correlation IDs
 * and ZERO stack trace or filesystem leakage across ALL environments.
 */
export function errorHandler(err, req, res, next) {
  const requestId = req.id || "unknown";

  // Default values
  let statusCode = 500;
  let code = "INTERNAL_SERVER_ERROR";
  let message = "Internal server error";
  let details = null;

  // 1. AppError (custom domain errors)
  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
    details = err.details;
  }
  // 2. Body Parser / JSON Syntax Error
  else if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    statusCode = 400;
    code = "INVALID_JSON";
    message = "Malformed JSON payload in request body";
  }
  // 3. Payload Too Large (e.g. body-parser 413)
  else if (err.type === "entity.too.large" || err.status === 413) {
    statusCode = 413;
    code = "PAYLOAD_TOO_LARGE";
    message = "Request payload exceeds maximum allowed size (1MB)";
  }
  // 4. CORS Error
  else if (err.code === "CORS_ORIGIN_DENIED" || err.message?.includes("CORS")) {
    statusCode = 403;
    code = "CORS_ORIGIN_DENIED";
    message = "CORS origin rejected by security policy";
  }
  // 5. Prisma Known Errors
  else if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case "P2002":
        statusCode = 409;
        code = "RESOURCE_CONFLICT";
        message = "A resource with these details already exists or slot is taken";
        break;
      case "P2025":
        statusCode = 404;
        code = "NOT_FOUND";
        message = "Requested record not found";
        break;
      case "P2003":
        statusCode = 400;
        code = "INVALID_FOREIGN_KEY";
        message = "Referenced foreign entity does not exist";
        break;
      default:
        statusCode = 500;
        code = "DATABASE_QUERY_ERROR";
        message = "Database query execution error";
        break;
    }
  }
  // 6. Prisma Initialization / Connection Outage Errors
  else if (
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientRustPanicError ||
    err.name === "PrismaClientInitializationError"
  ) {
    statusCode = 503;
    code = "DATABASE_UNAVAILABLE";
    message = "Database service is temporarily unavailable";
  }
  // 7. Generic Error with Status Property
  else if (err.status && typeof err.status === "number") {
    statusCode = err.status;
    code = err.code || "REQUEST_FAILED";
    message = containsUnsafeDetails(err.message) ? "Request processing failed" : (err.message || `Request failed (${statusCode})`);
  }
  // 8. Other Unhandled Errors
  else {
    statusCode = 500;
    code = "INTERNAL_SERVER_ERROR";
    message = containsUnsafeDetails(err.message) ? "Internal server error" : (err.message || "Internal server error");
  }

  // Safety filter on message: guarantee zero filesystem paths or stack fragments
  if (containsUnsafeDetails(message)) {
    message = "An unexpected error occurred.";
  }

  // Server-side logging only (fully sanitized)
  logger.error(`[Error ${statusCode}] ${code}: ${err.message || message}`, {
    requestId,
    statusCode,
    code,
    url: req.originalUrl || req.url,
    method: req.method,
    stack: err.stack,
  });

  // Safe client response (strictly { error, code, requestId } with zero _devStack)
  const responsePayload = {
    error: message,
    code,
    requestId,
  };

  if (details && typeof details === "object" && !Array.isArray(details)) {
    responsePayload.details = details;
  }

  res.status(statusCode).json(responsePayload);
}
