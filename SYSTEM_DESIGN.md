# System Design Overview — Vitalis Health

This document describes the stabilized architecture, concurrency controls, external integration boundaries, and design trade-offs implemented in Vitalis Health.

---

## 1. Overall System Architecture

Vitalis Health uses a three-tier web architecture:
- **Client SPA (`frontend/`):** React 18 + Vite + React Router 6 + Tailwind CSS communicating via HTTPS JSON (`frontend/src/api.js`) with `Authorization: Bearer <JWT>`.
- **API & Worker (`backend/`):** Node.js ESM + Express 4 exposing role-protected REST endpoints alongside a 5-minute `node-cron` background worker (`src/jobs/reminders.js`) inside the API process.
- **Database (`backend/prisma/schema.prisma`):** PostgreSQL (managed via Supabase in production) accessed through Prisma ORM. Supabase provides PostgreSQL only; authentication, file logic, and scheduling live in Express/Prisma.

---

## 2. Authentication and Authorization

- **Authentication Paths:**
  - Email/password login (`POST /api/auth/login`) verifies bcrypt hashes and enforces `isEmailVerified === true`, issuing an HMAC-SHA256 JWT via `jsonwebtoken`. Failed logins record `LOGIN_FAILURE` audit logs and increment per-account+IP rate limiting (`middleware/rateLimiter.js`).
  - Google Sign-In (`GET /api/auth/google/url` -> `/api/calendar/oauth/callback` -> `POST /api/auth/exchange`) uses single-use DB-backed `OAuthState` tokens (`expiresAt`, `used: true`) and swaps a 60-second opaque `exchangeCode` for a JWT via `POST`, keeping tokens out of browser redirect URLs.
- **Client Session Expiry UX (`frontend/src/api.js`, `App.jsx`, `Login.jsx`):**
  - Client JWT payload decoding clears expired/malformed local sessions before mounting protected routes.
  - Authenticated requests receiving `HTTP 401` clear storage and redirect to `/login` with `"Your session has expired. Please log in again."` while ignoring `403`, network errors (`status === 0`), `5xx`, public auth routes, and delayed `401`s from an earlier `sessionGeneration`.
- **Authoritative Server Authorization (`middleware/auth.js` + route handlers):**
  - Backend `jwt.verify` + `requireRole(...)` + record-level ownership checks (and doctor-patient appointment checks in `routes/medicalHistory.js`) enforce access control independently of frontend routes.

---

## 3. Appointment Booking Lifecycle

Appointments move explicitly between persisted states (`HELD`, `BOOKED`, `COMPLETED`, `CANCELLED`, `CANCELLED_BY_LEAVE`) plus runtime temporal classification (`UPCOMING`, `ONGOING`, `OVERDUE`) computed from UTC `slotStart`/`slotEnd` instants without mutating historical rows:

```mermaid
sequenceDiagram
    actor Patient
    participant UI as Booking UI
    participant API as Express API
    participant DB as PostgreSQL (DoctorProfile Lock + Appointment)
    participant AI as Google Gemini
    participant Ext as SMTP & Google Calendar

    Patient->>UI: Pick doctor & clinic-TZ slot
    UI->>API: POST /api/appointments/hold
    API->>DB: BEGIN + SELECT DoctorProfile FOR UPDATE
    DB->>DB: Clean expired holds/cancelled at exact slotStart & check overlap
    DB-->>API: INSERT status="HELD", holdExpiresAt=now+TTL (or P2002 -> 409)
    API-->>UI: 201 { appointmentId, holdExpiresAt }
    Note over UI: Displays live MM:SS countdown from holdExpiresAt
    Patient->>UI: Enter symptoms & Confirm
    UI->>API: POST /api/appointments/:id/confirm
    API->>AI: generatePreVisitSummary (outside DB lock, bounded timeout/retry)
    AI-->>API: Structured JSON (or deterministic fallback with urgency=null, _aiFailed=true)
    API->>DB: BEGIN + SELECT DoctorProfile FOR UPDATE + updateMany HELD->BOOKED (holdExpiresAt > now)
    DB-->>API: Committed BOOKED row
    API->>Ext: Non-blocking SMTP + Calendar insert (post-commit)
    API-->>UI: 200 Booking + truthful integrations outcome
```

---

## 4. Per-Doctor Locking and Concurrency

To prevent interval overlap races (for example, changing `slotDurationMin` from 30m to 60m or concurrent reschedule vs hold vs leave approval) without adding a PostgreSQL exclusion constraint migration:
- **Lock Protocol (`backend/src/utils/locking.js`):** `withDoctorLockTransaction(doctorIds, fn)` deduplicates and sorts target `doctorId`s lexicographically to avoid multi-doctor deadlocks, locks matching `DoctorProfile` rows using parameterized `SELECT id FROM "DoctorProfile" WHERE id = $1 FOR UPDATE`, re-reads scheduling state inside the transaction, and runs all validations/writes inside that short transaction.
- **Unique Slot Key (`Appointment_doctorId_slotStart_key`):** Provides a second database-level defense rejecting simultaneous inserts with Prisma `P2002` (mapped cleanly to `HTTP 409`).
- **Transient Serialization Retries:** Bounded retries handle transient transaction contention, while Gemini, SMTP, and Google Calendar calls never run inside DB locks so external latency cannot hold row locks or duplicate side effects.

---

## 5. Doctor Leave Approval & Conflict Handling

```mermaid
sequenceDiagram
    actor Admin
    participant API as Admin/Leave Service
    participant DB as PostgreSQL (Doctor Lock Tx)
    participant Ext as Calendar + SMTP + Notifications

    Admin->>API: POST /api/admin/leave-requests/:id/approve (or direct leave)
    API->>DB: Lock DoctorProfile FOR UPDATE
    DB->>DB: Validate REQUESTED status & clinic YYYY-MM-DD bounds
    DB->>DB: Upsert DoctorLeave & conditionally approve DoctorLeaveRequest
    DB->>DB: updateMany conflicting BOOKED/HELD in day bounds -> CANCELLED_BY_LEAVE
    DB-->>API: Commit & return affected BOOKED list
    loop Each affected BOOKED appointment (post-commit)
        API->>Ext: Delete patient & doctor Calendar events (graceful on error)
        API->>Ext: Send cancellation email & idempotent Notification
    end
    API-->>Admin: 200 { affectedAppointments, invalidatedHolds, integrations }
```

All conflict transitions commit atomically inside the doctor lock; post-commit Calendar deletes, `EmailLog` entries, and idempotent in-app notifications (`idempotencyKey`) degrade gracefully on external failure.

---

## 6. Gemini Integration and Fallback Behavior

- **Client & Config (`backend/src/services/llm.js`, `config/env.js`):** Uses `@google/genai` with `GEMINI_MODEL` env override (default `gemini-3.8-flash`), `maxOutputTokens: 4096`, per-attempt `AbortController` + HTTP timeout (`GEMINI_TIMEOUT_MS=8000` default), and bounded retries (`GEMINI_MAX_RETRIES=2` default) **only** for transient errors (`429`, `5xx`, timeout, network failure). Permanent errors (`401`/`403` auth failure, `404` unsupported model, `400`, missing API key) fail immediately without wasting hold time.
- **Structured Output & Honest Fallback:** Both pre-visit triage and post-visit summaries enforce JSON schemas and return deterministic fallback objects (`_aiFailed: true`) on any failure. Failed or unsupported AI urgency values persist and serialize as `null` (`Not Assessed`), never fabricated as `"MEDIUM"`, and legacy database rows containing `urgency: "MEDIUM"` + `_aiFailed: true` are resolved cleanly at API serialization/UI time without DB backfill. Logs emit error categories (`category`, `model`, `status`, `attempts`) without secrets or raw symptoms.

---

## 7. Medication Reminder Scheduling and Lifecycle

- **Clinic-Timezone Day Semantics (`backend/src/utils/medications.js`, `utils/timezone.js`):** Prescription start date resolves with strict precedence (`prescribedAt` -> earliest `MedicationReminder.createdAt` -> `COMPLETED` `appointment.updatedAt` -> `slotStart` -> `createdAt`) converted to clinic-timezone calendar day keys (`Asia/Kolkata`). A `N`-day regimen is active on calendar offsets `0 .. N-1` and classified `EXPIRED` starting on day `N`; missing/invalid durations classify `UNKNOWN` without mutating records.
- **Cron Scheduling (`routes/appointments.js`, `jobs/reminders.js`):** Consultation completion converts frequency strings into waking-hour doses (`08:00`–`22:00` clinic time) stored as UTC instants, omitting already-elapsed day-1 slots and never scheduling past `durationDays`. The 5-minute worker enforces atomic `sent: false -> true` claiming plus staleness (`MEDICATION_REMINDER_MAX_STALENESS_MINUTES`, default 60m) and active-regimen checks so overdue reminders remain suppressed (`sent: false`, never faked `sent: true`).

---

## 8. External Integration Reliability

- **Google Calendar (`services/calendar.js`):** Passes exact `refresh_token`/`expiry_date` OAuth fields, preserves existing `refreshToken` when OAuth omits it on reauthorization, and isolates cross-doctor rescheduling outside locks (deleting the old doctor's event with `appt.doctor.userId`, creating the new doctor's event with `targetDoctor.userId`, and updating `doctorCalendarEventId`).
- **Email Retry Queue (`services/email.js`):** Uses pre-send `EmailLog` rows (`RETRYING` -> `SENT` / `FAILED`). `retryFailedEmails()` marks overdue medication/appointment reminder emails `EXPIRED` cleanly and atomically claims `FAILED` rows (`status: "FAILED" -> "RETRYING"` with `attempts < 5`) so concurrent workers do not duplicate retries.
- **Truthful Outcomes (`utils/integrations.js`):** Mutations report an additive `integrations` summary (`ACCEPTED`, `QUEUED_FOR_RETRY`, `UNCONFIGURED`, `FAILED`, `SYNCHRONIZED`, `NOT_CONNECTED`, `PARTIAL`) without blocking appointment state transitions.

---

## 9. Application-Level Audit Logging

`backend/src/services/audit.js` records authentication, security denials, clinical record accesses, booking transitions, leave approvals, and admin mutations in PostgreSQL `AuditLog`:
- Recursively strips passwords, hashes, JWTs, OAuth tokens, and summarizes raw clinical text before insert.
- Separates routine `failedLoginAttempts` (`LOGIN_FAILURE`, `GOOGLE_LOGIN_FAILURE`) from flagged security incidents (`FLAGGED_SECURITY_WHERE` shared identically by metric counts and `recentSecurityEvents`).
- Supports case-insensitive PostgreSQL search (`mode: "insensitive"`) and paginated admin queries with zero `PUT`/`PATCH`/`DELETE` endpoints.

---

## 10. Deployment Architecture and Known Trade-Offs

| Area | Current Design | Deliberate Trade-Off / Known Limitation |
| :--- | :--- | :--- |
| **Background Worker** | In-process `node-cron` on API server | Simple single-service deployment on Render; moving to multi-instance horizontal scaling would rely on DB atomic claims and/or a dedicated worker process. |
| **Email `RETRYING` Recovery** | Disabled auto-reclaim of stuck `RETRYING` rows | `EmailLog` stores only `createdAt` (no `updatedAt`/claim lease timestamp), so time-based auto-recovery cannot safely distinguish a hung crash from a slow in-flight SMTP attempt without duplicate-send risk; deferred until migration. |
| **Audit Storage** | Application-level append-only table | No update/delete API routes exist, though database-level hash chaining or immutable SQL triggers are not implemented. |
| **Overlap Protection** | `DoctorProfile` `FOR UPDATE` locks + unique start index | Reliable across single/multi-slot mutations without migrating schema to PostgreSQL exclusion constraints, assuming all mutations follow the shared locking protocol. |
| **External Sync Replay** | Emails retry via `EmailLog`; Calendar does not replay | Failed email sends retry up to 5 attempts; failed Calendar syncs fail gracefully and surface status to users without an async Calendar queue. |
