# Vitalis Health — Healthcare Appointment & Follow-Up Manager

Vitalis Health is a full-stack clinic appointment, clinical documentation, and follow-up platform with dedicated portals for **Patients**, **Doctors**, and **Clinic Administrators**.

Originally developed as a summer internship project, the repository has been stabilized through targeted engineering audits covering concurrency safety, clinic-timezone scheduling, AI reliability, integration truthfulness, expired-session handling, and automated regression testing.

> **Clinical & Compliance Notice:** Vitalis Health is an educational/portfolio healthcare workflow application. It is **not** HIPAA-certified, clinically validated, or intended for commercial medical or production diagnostic use. AI triage and summary outputs are informational aids only; attending clinicians remain the sole clinical authority.

---

## Key Capabilities by Role

### Patient Portal
- **Authentication & Verification:** Email/password registration with time-limited email verification tokens, Google OAuth 2.0 Sign-In (`AUTH_LOGIN` state + single-use exchange code), and automatic client handling of expired sessions alongside authoritative backend JWT validation.
- **Practitioner Discovery & Two-Phase Booking:** Case-insensitive specialization filtering, clinic-timezone slot generation (`Asia/Kolkata` default), timed slot reservation (`HELD` with live `MM:SS` countdown tied to `holdExpiresAt`), symptom submission, and confirmation (`BOOKED`).
- **Truthful Integration Feedback:** Displays confirmed booking status independently of email/Calendar outcomes and clearly distinguishes transport acceptance, retry queuing, Calendar sync, not-connected state, or failure.
- **Appointment Management & History:** Distinguishes upcoming, ongoing, overdue uncompleted, and completed visits; supports rescheduling, cancellation, longitudinal clinical history search, and medication lifecycle grouping (Active, Past Regimen, and Unknown Duration).
- **Google Calendar Sync & Notifications:** Optional OAuth Calendar linking for event creation/updates/deletions and an in-app notification center.

### Doctor Portal
- **Clinical Queue & Overdue Charting:** Separates upcoming/ongoing active queue visits from past overdue uncompleted `BOOKED` visits so historical uncompleted visits stay chartable without inflating upcoming counts.
- **AI Pre-Visit Intake (with Honest Status):** Displays AI urgency (`LOW`, `MEDIUM`, `HIGH`), chief complaint, and screening questions when available, or surfaces unassessed / fallback state (`Not Assessed`) cleanly without fabricating priority.
- **Consultation Workspace:** Draft saving (`PATCH /api/appointments/:id/draft`), clinical notes, multi-item structured prescriptions, and consultation completion (`POST /api/appointments/:id/complete`) with plain-language discharge notes and clinic-timezone medication reminder scheduling.
- **Practice Schedule & Leave Requests:** Weekday hours and slot duration updates (warning on existing out-of-hours bookings) plus leave request submission.

### Administrator Portal
- **Practitioner & Leave Management:** Onboard doctors, update profiles/working hours/slot durations, review doctor leave requests, or mark leave directly with atomic conflict cancellation for overlapping `BOOKED`/`HELD` appointments.
- **Clinic Operations Analytics:** Separates active upcoming/ongoing appointments from past overdue uncompleted `BOOKED` rows, plus completed and cancelled totals.
- **Security & Audit Center:** Filterable, paginated application-level audit trail with case-insensitive search and consistent metrics separating routine failed logins from flagged security events.

---

## Technology Stack

| Layer | Implemented Technology | Notes |
| :--- | :--- | :--- |
| **Frontend** | React 18, Vite, React Router 6, Tailwind CSS, Material Symbols Outlined | Responsive glassmorphic UI with role-guarded routes |
| **Backend** | Node.js (ESM), Express 4 | REST API, security headers, CORS allowlist, rate limiters, request IDs |
| **ORM & Database** | Prisma ORM 5, PostgreSQL (**Supabase Managed PostgreSQL**) | Supabase is used strictly as managed PostgreSQL (not Supabase Auth or Storage) |
| **Authentication** | `jsonwebtoken` (JWT), `bcryptjs`, Google OAuth 2.0 | Custom JWT + Google Sign-In; no refresh-token rotation |
| **AI / LLM** | Google Gemini (`@google/genai`, default `gemini-3.8-flash`) | Configurable via `GEMINI_MODEL`, bounded timeout/retry, deterministic fallback |
| **Calendar Sync** | Google Calendar API v3 (`googleapis`) | Per-user OAuth tokens (`access_token`, `refresh_token`) |
| **Email & Jobs** | Brevo HTTPS API v3 / Nodemailer (SMTP) + `node-cron` | Port-443 HTTPS transport for Render free tier (`BREVO_API_KEY`) or SMTP fallback, bounded timeouts, `EmailLog` tracking, 5-min cron |
| **Deployment** | Render | Frontend Render Static Site + Backend Render Web Service |

---

## Architecture Overview

```mermaid
flowchart TB
    Browser["Patient / Doctor / Admin Browser\n(React 18 + Vite SPA)"] -->|HTTPS JSON + Bearer JWT| API["Node.js + Express REST API\n(CORS, Rate Limiter, RBAC, Error Sanitizer)"]
    API --> Prisma["Prisma ORM Client\n(public schema in prod / vitalis_test in tests)"]
    Cron["node-cron Worker\n(Medication Reminders + Email Retries)"] --> Prisma
    Prisma --> Postgres["Supabase Managed PostgreSQL\n(Row Locks & Unique Constraints)"]
    API -->|"Pre/Post-Visit JSON (Bounded Timeout/Retry)"| Gemini["Google Gemini API\n(@google/genai)"]
    API -->|"HTTPS / SMTP (Bounded Timeout)"| Email["Brevo API v3 (HTTPS 443)\nor SMTP Fallback"]
    API -->|"OAuth2 / Events Insert-Patch-Delete"| GCal["Google Calendar API v3"]
```

---

## Core Engineering Decisions

- **Two-Phase Booking + Uniqueness Constraint:** `POST /api/appointments/hold` inserts an atomic `HELD` row backed by `@@unique([doctorId, slotStart])` in PostgreSQL (`P2002` conflict detection) before `POST /api/appointments/:id/confirm` transitions `HELD` -> `BOOKED`.
- **Per-Doctor Transaction Locking (`locking.js`):** Scheduling mutations (`hold`, `confirm`, `reschedule`, `cancel`, doctor schedule updates, leave approval) lock `DoctorProfile` rows via parameterized `SELECT ... FOR UPDATE` in deterministic doctor ID order before reading/checking overlaps, then execute external calls strictly **after** commit.
- **Atomic Conditional State Transitions:** Route handlers and workers use conditional `updateMany` claims (e.g., `status: "HELD"`, `status: "BOOKED"`, `status: "FAILED"` -> `"RETRYING"`, `sent: false` -> `true`) to guarantee single-winner concurrency.
- **Clinic-Timezone Storage & Interpretation:** Database timestamps store UTC instants while slot validity, working hours, medication calendar-day expiry, and dose scheduling interpret `CLINIC_TIMEZONE` (`Asia/Kolkata` default) consistently regardless of OS/server `TZ`.
- **Authoritative Backend RBAC & Ownership Checks:** Role guards (`requireRole`) and ownership/relationship checks (including strict doctor-patient relationship verification for medical history access) run server-side on every protected endpoint.
- **Gemini Structured JSON, Bounded Retries & Honest Fallbacks:** Uses configured `GEMINI_MODEL` (`gemini-3.8-flash` default), defaults to `LOW` thinking for `gemini-3.8-flash` (without assuming identical `thinkingConfig` across all Gemini 3 models), omits SDK `X-Server-Timeout` below Google's 10s minimum while keeping shorter client `AbortSignal` timeouts for tests, disables compounded SDK-internal retries, enforces an overall 45s retry/rate-limit budget, and falls back deterministically with `urgency: null` (`_aiFailed: true`) on failures.
- **Render-Compatible HTTPS Email Transport & Bounded Timeouts:** Uses Brevo's HTTPS transactional API (`POST https://api.brevo.com/v3/smtp/email` over port 443) when `BREVO_API_KEY` is configured (Render free services block SMTP ports 25/465/587), without silently falling back to blocked SMTP when Brevo fails. SMTP remains supported where permitted with bounded Nodemailer socket timeouts, all transports share an overall `EMAIL_TIMEOUT_MS` (default `8000`ms) deadline, patient/doctor emails dispatch concurrently via `Promise.all`, and stale verification emails, expired reminders, and synthetic `.test` addresses are excluded from live provider dispatch.
- **Medication Lifecycle & Stale Reminder Suppression:** Prescriptions resolve start time cleanly (`prescribedAt` -> earliest reminder -> completed `updatedAt` -> `slotStart` -> `createdAt`), classify `ACTIVE` vs `EXPIRED` (`"Past Regimen"` / `"Prescription Period Ended"`) vs `UNKNOWN` by clinic calendar day, omit already-elapsed day-1 doses, and suppress/expire stale medication and appointment reminder retries past configured windows.
- **Graceful & Truthful External Integrations:** Booking, rescheduling, cancellation, consultation completion, and leave approval never roll back or return `500` when Gemini, SMTP, or Google Calendar fail; API responses include an `integrations` status object reflecting actual outcomes.
- **Application-Level Audit Trail:** Security/clinical/admin events are recorded append-only in PostgreSQL with automated secret/credential redaction and summarized clinical text (no `PUT`, `PATCH`, or `DELETE` audit routes exposed).

---

## Repository Structure

```text
healthcare-appointment-manager/
├── .github/workflows/ci.yml           # GitHub Actions CI (Postgres 16 service + build + tests)
├── .gitignore
├── README.md
├── SYSTEM_DESIGN.md
├── backend/
│   ├── prisma/
│   │   ├── migrations/                # PostgreSQL Prisma migration history
│   │   ├── schema.prisma              # Relational PostgreSQL schema
│   │   └── seed.js                    # Local synthetic demo account seeder
│   ├── src/
│   │   ├── config/env.js              # Environment validation (non-secret reporting)
│   │   ├── jobs/reminders.js          # 5-min cron worker (medication & 24h appt reminders + retries)
│   │   ├── middleware/                # auth, rateLimiter, requestId, security, errorHandler
│   │   ├── routes/                    # admin, appointments, auth, calendar, doctors, medicalHistory, notifications
│   │   ├── services/                  # audit, calendar, email, leave, llm, notifications
│   │   ├── utils/                     # appointmentClassification, db, formatters, integrations, locking,
│   │   │                              # logger, medications, shutdown, timezone, validators
│   │   ├── app.js                     # Express app assembly
│   │   └── index.js                   # Server boot + cron startup + graceful shutdown
│   ├── tests/                         # 19 *.test.js automated suites + isolation helpers
│   ├── .env.example
│   └── package.json
└── frontend/
    ├── src/
    │   ├── components/                # Shared, patient, doctor, and admin UI components & modals
    │   ├── pages/                     # Login, Register, VerifyEmail + patient/, doctor/, admin/ pages
    │   ├── utils/                     # formatters.js, clinicalHelpers.js
    │   ├── api.js                     # Fetch client, safe localStorage session helpers, 401 expiry handling
    │   ├── App.jsx                    # Route guards & session expiry listener
    │   ├── index.css                  # Tailwind + light clinical glass styling
    │   └── main.jsx
    ├── .env.example
    └── package.json
```

---

## Local Development Setup

### Prerequisites
- Node.js 22+ (verified on Node.js 24 locally and in CI) and npm 9+
- PostgreSQL 14+ (local PostgreSQL or Supabase PostgreSQL)

### 1. Backend Setup
```bash
cd backend
npm ci
cp .env.example .env
```
Set your PostgreSQL connection strings (`DATABASE_URL`, `DIRECT_URL`) and `JWT_SECRET` in `backend/.env`, then generate the Prisma client, deploy migrations, and optionally seed local synthetic demo accounts:
```bash
npx prisma generate
npx prisma migrate deploy
npm run seed
npm run dev
```

### 2. Frontend Setup
```bash
cd frontend
npm ci
cp .env.example .env
npm run dev
```
Open `http://localhost:5173`.

### Seeded Synthetic Demo Accounts (Local / Test Seed Only)
When running `backend/prisma/seed.js` on a local/development database:
- **Admin:** `admin@clinic.test` / `Admin@123`
- **Doctor:** `dr.rao@clinic.test` / `Doctor@123`
- **Doctor (Secondary):** `dr.second@clinic.test` / `Doctor@123`
- **Patient:** `patient@clinic.test` / `Patient@123`

Never rely on seeded credentials in production.

---

## Environment Variables Reference

All `.env*` secret files are excluded by `.gitignore`. Examples with placeholders live in `backend/.env.example` and `frontend/.env.example`.

### Backend (`backend/.env`)

| Variable | Environment | Default / Example | Purpose |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | All | `development` / `test` / `production` | Enables test isolation (`test`) or strict production config checks |
| `PORT` | All | `5000` | HTTP server listening port |
| `FRONTEND_URL` | Required in Prod | `http://localhost:5173` | Authorized CORS origin and OAuth/verification redirect base |
| `DATABASE_URL` | Required | `postgresql://...?schema=public` | Pooled PostgreSQL connection URL |
| `DIRECT_URL` | Required | `postgresql://...` | Direct PostgreSQL URL used for `prisma migrate deploy` |
| `TEST_DATABASE_URL` | Optional (`test`) | `postgresql://...?schema=vitalis_test` | Dedicated isolated test DB URL (must not target `public`) |
| `JWT_SECRET` | Required (`>=32` chars prod) | Placeholder in `.env.example` | HMAC secret for signing and verifying JWTs |
| `JWT_EXPIRES_IN` | Optional | `7d` | Access token lifetime |
| `SLOT_HOLD_TTL_SECONDS` | Optional | `300` | Server hold duration before unconfirmed `HELD` slots expire |
| `CLINIC_TIMEZONE` | Optional | `Asia/Kolkata` | Clinic-local IANA timezone for schedules and reminder calculations |
| `GEMINI_API_KEY` | Optional | Empty | Enables live Gemini calls; deterministic fallback runs if missing |
| `GEMINI_MODEL` | Optional | `gemini-3.8-flash` | Gemini model ID used by `@google/genai` |
| `GEMINI_TIMEOUT_MS` | Optional | `20000` | Per-attempt AI request timeout in ms (SDK server timeout only emitted `>=10000`ms) |
| `GEMINI_TOTAL_TIMEOUT_MS` | Optional | `45000` | Overall Gemini deadline in ms across retries and rate-limit backoffs |
| `GEMINI_MAX_RETRIES` | Optional | `2` | Bounded retries for transient AI failures (`429`/`5xx`/timeout) within overall deadline |
| `GEMINI_THINKING_LEVEL` | Optional | `LOW` | Thinking level (`LOW` auto-applied for `gemini-3.8-flash`; set `NONE` to omit) |
| `MEDICATION_REMINDER_MAX_STALENESS_MINUTES` | Optional | `60` | Suppresses delayed medication reminders older than this window |
| `BREVO_API_KEY` | Optional | Empty | Enables Brevo HTTPS API v3 (`443`) exclusively (never silently falls back to SMTP) |
| `EMAIL_TIMEOUT_MS` | Optional | `8000` | Overall email request deadline in ms across Brevo `fetch` or SMTP handshake/send |
| `EMAIL_FROM` | Prod Email | `"Vitalis Health <no-reply@clinic.test>"` | Sender identity; must be a verified Brevo sender or domain when `BREVO_API_KEY` is set |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Optional | Blank / `587` | Fallback SMTP config when `BREVO_API_KEY` is unset; blank leaves dev no-op transport |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Optional | `http://localhost:5000/api/calendar/oauth/callback` | Google OAuth 2.0 credentials for Sign-In and Calendar sync |

### Frontend (`frontend/.env`)

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `VITE_API_URL` | `http://localhost:5000/api` | Base URL for backend API requests |
| `VITE_CLINIC_TIMEZONE` | `Asia/Kolkata` | Frontend clinic timezone matching backend `CLINIC_TIMEZONE` |

---

## Testing & Frontend Build

### Backend Automated Test Suite
Backend integration tests share an isolated PostgreSQL schema (`vitalis_test`) enforced by `backend/src/utils/db.js`. Tests fail immediately if `NODE_ENV=test` attempts to connect to `public`. Tests mock Gemini, SMTP, and Google Calendar so no external network calls or real emails/events are sent.

Always run tests sequentially (`--test-concurrency=1`, already included in `npm test`):
```bash
cd backend
npm test
```

Focused suite execution example:
```bash
cd backend
NODE_ENV=test node --test --test-concurrency=1 tests/database.isolation.test.js tests/phase4.reliability.test.js
```

### Frontend Production Build
```bash
cd frontend
npm run build
```

---

## Deployment Architecture (Render + Supabase PostgreSQL)
- **Backend Web Service (Render):** Root directory `backend`, build `npm ci && npx prisma generate && npx prisma migrate deploy`, start `npm start`.
- **Frontend Static Site (Render):** Root directory `frontend`, build `npm ci && npm run build`, publish `dist`, SPA rewrite rule `/*` -> `/index.html` (`200`), set `VITE_API_URL` and `VITE_CLINIC_TIMEZONE`.
- **Database (Supabase PostgreSQL):** Pooler URL in `DATABASE_URL`, direct session URL in `DIRECT_URL`.
- **Probes:** `GET /health` (`/api/health`) and `GET /ready` (`/api/ready`).

---

## API Overview

Protected routes require `Authorization: Bearer <token>`.

### Authentication (`/api/auth`)
- `POST /api/auth/register` — Public `PATIENT` signup + verification email
- `POST /api/auth/login` — Credential verification + JWT issue
- `POST /api/auth/verify-email` — Consume verification token and verify user
- `POST /api/auth/resend-verification` — Issue new verification token cleanly
- `GET /api/auth/google/url` — Generate Google OAuth Sign-In URL with `OAuthState`
- `POST /api/auth/exchange` — Exchange short-lived single-use code for JWT

### Doctors (`/api/doctors`)
- `GET /api/doctors` — Search practitioners (`?specialization=` case-insensitive)
- `GET /api/doctors/:doctorId/slots?date=YYYY-MM-DD` — Available clinic-timezone slots
- `GET /api/doctors/me` — Doctor: own profile, hours, and leaves
- `PATCH /api/doctors/me/schedule` — Doctor: update working hours & slot duration
- `POST /api/doctors/me/leave-requests` / `GET /api/doctors/me/leave-requests` — Doctor: submit/view leave requests

### Appointments (`/api/appointments`)
- `POST /api/appointments/hold` — Patient: Phase 1 atomic hold (`HELD`)
- `POST /api/appointments/:id/confirm` — Patient: Phase 2 confirmation (`BOOKED`), AI triage, emails, Calendar
- `GET /api/appointments/patient/mine` / `GET /api/appointments/doctor/mine` — Patient / Doctor queues
- `GET /api/appointments/:id` — Authorized patient, doctor, or admin appointment detail
- `PATCH /api/appointments/:id/draft` — Doctor: save clinical notes / prescription draft
- `POST /api/appointments/:id/complete` — Doctor: complete visit, discharge summary, schedule reminders
- `POST /api/appointments/:id/reschedule` — Patient / Doctor / Admin: reschedule time or doctor
- `POST /api/appointments/:id/cancel` — Patient / Doctor / Admin: cancel `BOOKED` visit

### Medical History, Notifications & Calendar
- `GET /api/medical-history/patient/mine` / `GET /api/medical-history/patient/mine/:appointmentId` — Patient clinical timeline
- `GET /api/medical-history/patient/:patientId` — Authorized Doctor / Admin access (blocks unrelated doctors)
- `GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`
- `GET /api/calendar/oauth/url`, `GET /api/calendar/oauth/callback`, `GET /api/calendar/status`

### Administration (`/api/admin`, `ADMIN` role required)
- `POST /api/admin/doctors`, `GET /api/admin/doctors`, `PATCH /api/admin/doctors/:id`
- `POST /api/admin/doctors/:id/leave`, `DELETE /api/admin/doctors/:id/leave/:leaveId`
- `GET /api/admin/leave-requests`, `POST /api/admin/leave-requests/:id/approve`, `POST /api/admin/leave-requests/:id/reject`
- `GET /api/admin/appointments`, `GET /api/admin/analytics`
- `GET /api/admin/audit-logs`, `GET /api/admin/audit-logs/stats`

---

## Known Limitations
- **Application-Level Audit Trail Only:** No `PUT`/`PATCH`/`DELETE` routes exist on `/api/admin/audit-logs`, but database-level cryptographic hash chains or triggers are not implemented.
- **Email Transport Selection, Sender Verification & Delivery Limitations:**
  - **Transport Selection:** `BREVO_API_KEY` selects Brevo HTTPS (`https://api.brevo.com/v3/smtp/email`) exclusively; SMTP is used only when `BREVO_API_KEY` is unset and `SMTP_HOST` + `SMTP_USER` are set; otherwise dev no-op (`UNCONFIGURED`) applies.
  - **Sender Verification:** Brevo requires `EMAIL_FROM` to use a verified Single Sender email address or DNS-authenticated domain; unverified senders or invalid recipients cause permanent HTTP 4xx rejections (`FAILED`, not auto-retried).
  - **Bounded Retries & Delivery Semantics:** Email `ACCEPTED` confirms provider acceptance (`201`/SMTP OK), not guaranteed inbox delivery or spam placement. Permanent rejections (`4xx`) and ambiguous request timeouts (where bytes may already have been submitted before abort) are marked `FAILED` without blind automatic retry; transient `5xx`/`429`/network failures queue for up to 5 attempts via the 5-minute cron, skipping stale verification emails (`>24h`/already verified), expired reminders, and synthetic `.test` recipients. Failed Calendar syncs still lack an automated replay queue, and crashed mid-flight `EmailLog` `RETRYING` rows are not auto-reclaimed without a future claim-timestamp migration.
- **Concurrency Mechanism:** Overlap protection relies on PostgreSQL `DoctorProfile` row locks plus `@@unique([doctorId, slotStart])` inside application transactions rather than a schema-level `tstzrange` exclusion constraint.
- **Session Model:** Uses stateless JWTs (expiry validated server-side with client expiry UX redirect) rather than server-stored refresh tokens or immediate revocation lists.
