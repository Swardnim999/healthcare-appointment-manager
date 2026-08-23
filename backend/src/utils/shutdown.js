import prisma from "./db.js";
import { stopBackgroundJobs } from "../jobs/reminders.js";
import { logger } from "./logger.js";

let isShuttingDown = false;

export async function gracefulShutdown(server, { signal = "SIGTERM", timeoutMs = 10000, exitProcess = true } = {}) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info(`[shutdown] Received ${signal}. Commencing graceful shutdown...`);

  // 1. Stop background jobs/cron
  try {
    stopBackgroundJobs();
    logger.info("[shutdown] Background cron jobs halted.");
  } catch (err) {
    logger.error("[shutdown] Error halting background jobs:", { error: err.message });
  }

  // 2. Close HTTP Server (stop accepting new requests)
  const closeServerPromise = new Promise((resolve) => {
    if (!server || typeof server.close !== "function") {
      return resolve();
    }
    server.close((err) => {
      if (err) {
        logger.error("[shutdown] Error closing HTTP server:", { error: err.message });
      } else {
        logger.info("[shutdown] HTTP server closed cleanly.");
      }
      resolve();
    });
  });

  // Force close after timeout
  let timerId = null;
  const timeoutPromise = new Promise((resolve) => {
    timerId = setTimeout(() => {
      logger.warn(`[shutdown] Forcefully closing remaining connections after ${timeoutMs}ms.`);
      resolve();
    }, timeoutMs);
  });

  await Promise.race([closeServerPromise, timeoutPromise]);
  if (timerId) clearTimeout(timerId);

  // 3. Disconnect database client
  try {
    await prisma.$disconnect();
    logger.info("[shutdown] Database connection closed.");
  } catch (err) {
    logger.error("[shutdown] Error disconnecting Prisma:", { error: err.message });
  }

  logger.info("[shutdown] Graceful shutdown complete.");

  if (exitProcess && process.env.NODE_ENV !== "test") {
    process.exit(0);
  }
}

export function registerShutdownHandlers(server) {
  process.on("SIGTERM", () => gracefulShutdown(server, { signal: "SIGTERM" }));
  process.on("SIGINT", () => gracefulShutdown(server, { signal: "SIGINT" }));

  process.on("unhandledRejection", (reason) => {
    logger.error("[process] Unhandled Promise Rejection:", { reason: String(reason) });
  });

  process.on("uncaughtException", (err) => {
    logger.error("[process] Uncaught Exception:", { error: err.message, stack: err.stack });
    gracefulShutdown(server, { signal: "uncaughtException", timeoutMs: 3000 });
  });
}
