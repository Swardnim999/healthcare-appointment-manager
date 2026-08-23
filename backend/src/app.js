import "dotenv/config";
import express from "express";
import cors from "cors";
import prisma from "./utils/db.js";

import { securityHeaders, corsOptionsDelegate } from "./middleware/security.js";
import { requestIdMiddleware } from "./middleware/requestId.js";
import { authRateLimiter, adminRateLimiter, generalApiLimiter } from "./middleware/rateLimiter.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { queryProtectionMiddleware } from "./utils/validators.js";

import authRoutes from "./routes/auth.js";
import doctorRoutes from "./routes/doctors.js";
import appointmentRoutes from "./routes/appointments.js";
import adminRoutes from "./routes/admin.js";
import calendarRoutes from "./routes/calendar.js";
import medicalHistoryRoutes from "./routes/medicalHistory.js";
import notificationRoutes from "./routes/notifications.js";

const app = express();

// 1. Request Correlation IDs (Assigned FIRST to trace all incoming requests including CORS checks)
app.use(requestIdMiddleware);

// 2. Middleware to ensure all error responses include requestId
app.use((req, res, next) => {
  const originalJson = res.json;
  res.json = function (body) {
    if (body && typeof body === "object" && res.statusCode >= 400 && !body.requestId) {
      body.requestId = req.id;
    }
    return originalJson.call(this, body);
  };
  next();
});

// 3. Security Headers & CORS
app.use(securityHeaders);
app.use(cors(corsOptionsDelegate));

// 3. Payload size protection (1MB limit) & URL-encoded parsing
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// 4. Query string protection
app.use(queryProtectionMiddleware);

// 5. Liveness & Readiness Probes (Root & /api paths)
async function livenessHandler(req, res) {
  res.json({
    status: "ok",
    ok: true,
    timestamp: new Date().toISOString(),
    requestId: req.id,
  });
}

async function readinessHandler(req, res) {
  try {
    // Quick, non-blocking DB probe
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      status: "ready",
      database: "connected",
      timestamp: new Date().toISOString(),
      requestId: req.id,
    });
  } catch (err) {
    res.status(503).json({
      status: "unhealthy",
      database: "disconnected",
      error: "Database probe failed",
      requestId: req.id,
    });
  }
}

app.get("/health", livenessHandler);
app.get("/api/health", livenessHandler);
app.get("/ready", readinessHandler);
app.get("/api/ready", readinessHandler);

// 6. Scoped Rate Limiters & API Routes
app.use("/api", generalApiLimiter);
app.use("/api/auth", authRateLimiter, authRoutes);
app.use("/api/doctors", doctorRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/admin", adminRateLimiter, adminRoutes);
app.use("/api/calendar", calendarRoutes);
app.use("/api/medical-history", medicalHistoryRoutes);
app.use("/api/notifications", notificationRoutes);

// 7. Centralized Error Handling Layer
app.use(errorHandler);

export default app;
