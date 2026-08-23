# Vitalis Health — Healthcare Appointment & AI Follow-Up Platform

A production-grade, full-stack clinical appointment lifecycle management system featuring dedicated portals for **Patients**, **Doctors**, and **Clinic Administrators**. Vitalis Health combines atomic concurrency controls, intelligent AI pre-visit triage intake, an interactive clinical consultation workspace, automated patient-friendly post-visit summaries, and multi-channel notifications.

---

## 🌐 Live Application & Submission Links

- **Live Application:** [https://vitalis-health.onrender.com](https://vitalis-health.onrender.com)
- **Backend API:** [https://vitalis-health-api.onrender.com](https://vitalis-health-api.onrender.com)
- **GitHub Repository:** [https://github.com/Swardnim999/healthcare-appointment-manager](https://github.com/Swardnim999/healthcare-appointment-manager)

> **Evaluator Note:** The GitHub repository is the official submission. The live application is hosted on Render with a managed Supabase PostgreSQL database.

---

## 📖 Overview

Vitalis Health solves critical workflow friction across clinical appointments:
1. **Intake & Triage:** Patients select specialized practitioners, reserve slots with 2-phase atomic locking, and submit preliminary symptoms. Google Gemini evaluates the symptoms for clinical urgency (`LOW`, `MEDIUM`, `HIGH`) and drafts intake questions for the practitioner.
2. **Consultation Workspace:** Doctors manage their live schedules, inspect patient timelines and AI triage summaries, record clinical notes, and prescribe structured medications.
3. **Post-Visit Translation:** The platform automatically translates clinical notes and prescriptions into plain, empathetic, patient-friendly guidance, schedules automated medication reminders, and syncs appointments with Google Calendar.
4. **Administration & Compliance:** Clinic admins manage practitioner onboarding, review leave requests with automated patient notification and cancellation, track analytics, and inspect immutable audit logs.

---

## 🚀 Key Features

### 👤 Patient Portal
- **Authentication & Security:** Email/password signup with verification token email delivery, Google OAuth 2.0 single sign-on, and secure JWT session management.
- **Doctor Discovery:** Search and filter verified practitioners by specialization and availability.
- **2-Phase Slot Reservation:** 5-minute atomic slot hold (`HELD`) preventing race conditions while patients complete symptom intake, followed by confirmation (`BOOKED`).
- **Appointment Management:** Up-to-date dashboard to track upcoming, completed, and cancelled visits with one-click cancellation and rescheduling.
- **Prescriptions & Reminders:** View active prescriptions and automated reminder schedules derived from doctor instructions.
- **Medical History Timeline:** Comprehensive chronological clinical record with AI post-visit summaries, doctor notes, and prescriptions.
- **Google Calendar Sync:** Connect Google account for automated event creation and updates on booking, reschedule, or cancellation.
- **In-App Notification Center:** Live alerts for booking confirmations, reschedules, leave-driven cancellations, and medication reminders.

### 🩺 Doctor Portal
- **Consultation Workspace:** Dedicated workspace for active appointments displaying patient history, symptoms, and AI-assessed triage summaries.
- **Schedule Management:** Define working hours per weekday and custom slot durations (15, 30, 45, 60 minutes).
- **Clinical Documentation:** Record clinical notes and compose multi-drug prescriptions (drug name, dosage, frequency, duration, instructions).
- **AI Post-Visit Summary Generation:** Automatically converts visit notes into patient-friendly summaries with clear follow-up actions upon completion.
- **Leave Request Management:** Submit leave requests with reason and dates; track approval status live.

### 🛡️ Administrator Portal
- **Practitioner Onboarding:** Create doctor user accounts, configure specialties, assign initial schedules, and reset access.
- **Leave Approval Workflow:** Review and approve/reject practitioner leave requests. Approvals automatically cancel conflicting bookings, notify affected patients, and invite them to rebook.
- **Clinic Analytics Dashboard:** Up-to-date metrics on total appointments, status distributions, active practitioners, and patient registrations.
- **Compliance Audit Center:** Filterable, paginated audit trail recording authentication attempts, authorization events, appointment state transitions, clinical record views, and security incidents.

---

## 🛠️ Tech Stack

| Layer | Technology | Description |
| :--- | :--- | :--- |
| **Frontend** | React 18, Vite, React Router 6, TailwindCSS, Lucide Icons | Responsive SPA with role-based navigation and glassmorphism styling |
| **Backend** | Node.js (ESM), Express 4 | RESTful API architecture with centralized error sanitization and middleware pipeline |
| **Database** | PostgreSQL, Prisma ORM 5 | Relational data persistence with strict unique constraints, indexes, and relations |
| **Cloud Database** | Supabase PostgreSQL | Managed PostgreSQL instance with connection pooling for production |
| **AI / LLM** | Google Gemini (`@google/genai`) | Model: `gemini-3.6-flash` for structured JSON intake triage & post-visit summaries |
| **Calendar Sync** | Google Calendar API (`googleapis`) | OAuth 2.0 authorization with token refresh and automated event dispatch |
| **Email Delivery** | Nodemailer (SMTP / Gmail) | Transactional email delivery with pre-send logging, status tracking, and retry worker |
| **Scheduling** | `node-cron` | Background worker for medication reminder delivery and failed email retries |
| **Deployment** | Render | Frontend: Render Static Site; Backend: Render Web Service |

---

## 🏗️ System Architecture

```
                      ┌─────────────────────────────────┐
                      │   React + Vite Frontend (SPA)   │
                      │  (Render Static Site / HTTPS)   │
                      └────────────────┬────────────────┘
                                       │ HTTPS / JSON (JWT / OAuth)
                                       ▼
                      ┌─────────────────────────────────┐
                      │     Node.js + Express API       │
                      │   (Render Web Service / ESM)    │
                      ├─────────────────────────────────┤
                      │ • RBAC Authorization Middleware │
                      │ • IP + Account Rate Limiter     │
                      │ • Request ID Tracing (UUIDv4)   │
                      │ • Error Sanitization Pipeline   │
                      │ • Background Cron Reminders     │
                      └───────┬───────────────┬─────────┘
                              │               │
            ┌─────────────────┴─┐           ┌─┴─────────────────┐
            │    Prisma ORM     │           │ External Services │
            └─────────┬─────────┘           ├───────────────────┤
                      │                     │ • Google Gemini   │
                      ▼                     │   (3.6-Flash AI)  │
      ┌───────────────────────────────┐     │ • Google Calendar │
      │     Supabase PostgreSQL       │     │   (OAuth 2.0 API) │
      ├───────────────────────────────┤     │ • SMTP Email      │
      │ • Schema: public (Production) │     │   (Nodemailer)    │
      │ • Schema: vitalis_test (CI)   │     └───────────────────┘
      │ • Atomic Unique Constraints   │
      └───────────────────────────────┘
```

---

## 👥 User Roles & Demo Access

> **Note:** The credentials below are for **local development and seeded testing databases only**.

| Role | Seeded Email (Local) | Seeded Password | Permissions |
| :--- | :--- | :--- | :--- |
| **Administrator** | `admin@clinic.test` | `Admin@123` | Practitioner onboarding, leave reviews, clinic analytics, audit logs |
| **Doctor** | `dr.rao@clinic.test` | `Doctor@123` | Schedule configuration, consultation workspace, clinical notes, prescriptions |
| **Doctor (Alt)** | `dr.second@clinic.test` | `Doctor@123` | Secondary cardiologist profile for multi-practitioner testing |
| **Patient** | `patient@clinic.test` | `Patient@123` | Doctor discovery, slot holds, bookings, medical history, calendar sync |

---

## 🤖 AI Implementation & Clinical Boundaries

Vitalis Health integrates **Google Gemini** (`gemini-3.6-flash` via `@google/genai`) in [`backend/src/services/llm.js`](./backend/src/services/llm.js).

### 1. Pre-Visit Clinical Intake Triage
- **Input:** Patient-submitted symptom description during booking.
- **Output:** Structured JSON containing:
  - `urgency`: Assessed as `LOW`, `MEDIUM`, or `HIGH`.
  - `chiefComplaint`: Concise medical symptom summary.
  - `suggestedQuestions`: 3 targeted clinical screening questions for the doctor.
- **Clinical Intake Boundary:** The AI acts strictly as an intake assistant. It **never diagnoses** diseases or suggests treatments.

### 2. Post-Visit Patient-Friendly Translation
- **Input:** Doctor's clinical notes and structured prescription.
- **Output:** Structured JSON containing:
  - `summary`: Plain, warm, patient-accessible explanation avoiding confusing medical jargon.
  - `medicationSchedule`: Simplified dosage and timing instructions per drug.
  - `followUpSteps`: Clear next steps and warning flags.
- **Medical Communication Boundary:** The doctor remains the sole clinical authority. The AI does not invent diagnoses or alter prescribed dosages.

### 3. Deterministic Fallback Mechanism
If the Gemini API is unreachable, times out, or encounters rate limits, the system catches the error, sets `_aiFailed: true`, and returns a deterministic, structured fallback. **Booking and visit completion flows never crash or block due to an AI service outage.**

---

## 🔒 Security & Production Hardening

- **Account & IP-Aware Rate Limiting:** `authRateLimiter` isolates login attempts by `(IP + Email)`. Failed attempts against one account do not lock out other users on the same network. Counters reset immediately upon successful login (`resetOnSuccess`).
- **Data Protection & Sanitization:** Passwords and password hashes are unconditionally stripped from logs, audit trails, and API responses. Error payloads in production omit internal filesystem paths and stack traces.
- **Request Tracing:** Every HTTP transaction receives or propagates a unique `X-Request-ID` (UUIDv4) across client and server logs.
- **CORS & Origin Hardening:** Restricted to authorized production and local origins with preflight validation.
- **Payload & Input Bounds:** Strict payload limits (1 MB JSON) and query string size limits to prevent Denial of Service.
- **Immutable Audit Trail:** Comprehensive logging for logins, access denials, appointment booking/cancellation, doctor leave approvals, and clinical record access.
- **Health & Readiness Probes:**
  - `GET /health` / `GET /api/health`: Liveness probe (HTTP 200).
  - `GET /ready` / `GET /api/ready`: Readiness probe verifying live database connectivity.
- **Graceful Shutdown:** Intercepts `SIGTERM` and `SIGINT` to halt cron jobs, close active database connections, and terminate the HTTP server cleanly.

---

## 🧪 Testing & Quality Assurance

The backend includes a comprehensive automated test suite built with Node's native test runner (`node --test`).

```bash
cd backend
npm test
```

### Verified Test Coverage (16 Test Suites, 165+ Tests)
1. **`database.isolation.test.js`:** Verifies dynamic schema routing, fail-safe public schema guards, and isolated test execution in `vitalis_test`.
2. **`auth.security.test.js`:** Tests unauthenticated rejection, malformed headers, JWT expiry, cross-role RBAC, account isolation, and rate-limit lockout.
3. **`auth.verification.test.js`:** Tests email token creation, single-use token consumption, and expiry handling.
4. **`booking.concurrency.test.js`:** Validates simultaneous slot holds (exactly 1 winner, 409 conflict for losers), hold expiry re-booking, and double-booking prevention.
5. **`calendar.oauth.test.js`:** Verifies cryptographic OAuth state generation, one-time consumption, and Google Calendar event dispatch.
6. **`doctor.consultation.test.js`:** Tests consultation completion, prescription generation, and AI post-visit summaries.
7. **`leave.requests.test.js`:** Validates doctor leave request submission and lifecycle tracking.
8. **`leave.test.js`:** Tests admin leave creation, conflict resolution, and automated patient cancellation dispatch.
9. **`medical.history.test.js`:** Tests doctor access to authorized patient records and 403 blocks for unauthorized practitioners.
10. **`notifications.test.js`:** Tests multi-channel alerts and idempotent delivery.
11. **`reminders.medication.test.js`:** Tests medication dosage calculation and reminder cron scheduling.
12. **`email.retry.test.js`:** Verifies email failure logging, attempt counters, and retry workers.
13. **`reschedule.test.js`:** Tests appointment rescheduling, slot re-allocation, and calendar updates.
14. **`llm.summary.test.js`:** Tests prompt construction, JSON parsing, urgency normalization, and fallback handling.
15. **`audit.logs.test.js`:** Validates immutable audit event recording and metadata sanitization.
16. **`production.hardening.test.js`:** 27 comprehensive tests for CORS, payload limits, Prisma error masking, concurrency races, probes, and graceful shutdown.

---

## 💻 Local Development Setup

### Prerequisites
- Node.js 18+
- npm 9+
- PostgreSQL database (or local connection string)

### 1. Clone the Repository
```bash
git clone https://github.com/Swardnim999/healthcare-appointment-manager.git
cd healthcare-appointment-manager
```

### 2. Backend Setup
```bash
cd backend
npm install
cp .env.example .env
```

Configure `backend/.env`:
```env
PORT=5000
FRONTEND_URL=http://localhost:5173
DATABASE_URL="postgresql://username:password@localhost:5432/vitalis_db?schema=public"
DIRECT_URL="postgresql://username:password@localhost:5432/vitalis_db"
JWT_SECRET=your-super-secret-jwt-key
GEMINI_API_KEY=your-gemini-api-key
GEMINI_MODEL=gemini-3.6-flash
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-gmail-app-password
EMAIL_FROM="Vitalis Health <no-reply@clinic.test>"
```

Deploy migrations and seed demo data:
```bash
npx prisma generate
npx prisma migrate deploy
npm run seed
npm run dev
```
Backend API will be running at `http://localhost:5000`.

### 3. Frontend Setup
```bash
cd ../frontend
npm install
cp .env.example .env
```

Configure `frontend/.env`:
```env
VITE_API_URL=http://localhost:5000/api
```

Start the Vite development server:
```bash
npm run dev
```
Open `http://localhost:5173` in your browser.

---

## 📅 Google Calendar OAuth Setup

To enable Google Calendar synchronization for appointment bookings:

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Navigate to **APIs & Services → Library** and enable the **Google Calendar API**.
3. Configure the **OAuth Consent Screen** (User Type: External, Scopes: `https://www.googleapis.com/auth/calendar.events`).
4. Navigate to **Credentials → Create Credentials → OAuth client ID** (Application type: Web application).
5. Add Authorized JavaScript Origins:
   - Local: `http://localhost:5173`
   - Production: `https://vitalis-health.onrender.com`
6. Add Authorized Redirect URIs:
   - Local: `http://localhost:5000/api/calendar/oauth/callback`
   - Production: `https://vitalis-health-api.onrender.com/api/calendar/oauth/callback`
7. Copy the **Client ID** and **Client Secret** into your backend environment (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).

---

## ⚙️ Environment Variables Reference

### Backend (`backend/.env`)

| Variable | Required | Default / Example | Purpose |
| :--- | :---: | :--- | :--- |
| `PORT` | Optional | `5000` | HTTP listening port |
| `FRONTEND_URL` | Yes | `http://localhost:5173` | Allowed CORS origin |
| `DATABASE_URL` | Yes | `postgresql://...` | PostgreSQL connection string with connection pooling |
| `DIRECT_URL` | Yes | `postgresql://...` | Direct PostgreSQL connection string for Prisma migrations |
| `JWT_SECRET` | Yes | `your-secret-key` | Secret key for signing and verifying JWT tokens |
| `JWT_EXPIRES_IN` | Optional | `7d` | JWT access token expiration duration |
| `SLOT_HOLD_TTL_SECONDS`| Optional | `300` | Duration (seconds) a slot remains reserved during intake |
| `GEMINI_API_KEY` | Optional | `AIzaSy...` | Google Gemini API key for live AI summaries |
| `GEMINI_MODEL` | Optional | `gemini-3.6-flash` | Gemini model identifier |
| `SMTP_HOST` | Optional | `smtp.gmail.com` | SMTP host for email delivery (logs to console if empty) |
| `SMTP_PORT` | Optional | `587` | SMTP port |
| `SMTP_USER` | Optional | `user@example.com` | SMTP authentication username |
| `SMTP_PASS` | Optional | `app-password` | SMTP authentication password |
| `EMAIL_FROM` | Optional | `"Vitalis Health <...>" ` | Outbound email sender header |
| `GOOGLE_CLIENT_ID` | Optional | `...apps.googleusercontent.com` | Google OAuth 2.0 client ID |
| `GOOGLE_CLIENT_SECRET`| Optional | `GOCSPX-...` | Google OAuth 2.0 client secret |
| `GOOGLE_REDIRECT_URI` | Optional | `http://localhost:5000/...` | Google OAuth callback target |

### Frontend (`frontend/.env`)

| Variable | Required | Default / Example | Purpose |
| :--- | :---: | :--- | :--- |
| `VITE_API_URL` | Yes | `http://localhost:5000/api` | Base URL of the backend REST API |

---

## 📡 API Reference Overview

All protected routes require an `Authorization: Bearer <token>` header.

### Authentication & Authorization
- `POST /api/auth/register` — Public patient registration
- `POST /api/auth/login` — Email/password login with role and JWT return
- `GET /api/auth/verify-email?token=` — Email verification token consumption
- `POST /api/auth/resend-verification` — Resend verification link
- `GET /api/auth/google/url` — Generate Google OAuth consent URL with cryptographic state
- `POST /api/auth/google/exchange` — Exchange short-lived OAuth authorization code for session

### Practitioners & Schedules
- `GET /api/doctors` — Search doctors by specialization
- `GET /api/doctors/:id/slots?date=YYYY-MM-DD` — Retrieve available appointment slots for a date
- `GET /api/doctors/me/schedule` — Doctor: get personal schedule and working hours
- `PATCH /api/doctors/me/schedule` — Doctor: update working hours and slot duration
- `POST /api/doctors/me/leave-requests` — Doctor: submit a leave request
- `GET /api/doctors/me/leave-requests` — Doctor: view submitted leave requests

### Appointments & Consultations
- `POST /api/appointments/hold` — Patient: 2-phase slot reservation (5-min hold)
- `POST /api/appointments/:id/confirm` — Patient: confirm booking with symptoms & AI triage
- `GET /api/appointments/patient/mine` — Patient: list personal appointments
- `POST /api/appointments/:id/cancel` — Patient/Doctor/Admin: cancel booking
- `POST /api/appointments/:id/reschedule` — Patient: reschedule appointment to new slot
- `GET /api/appointments/doctor/mine` — Doctor: list assigned patient appointments
- `POST /api/appointments/:id/complete` — Doctor: submit notes, prescription, and AI post-visit summary

### Medical History & Notifications
- `GET /api/medical-history/patient/:id` — Doctor/Patient: view chronological clinical history
- `GET /api/notifications` — User: list notifications
- `PATCH /api/notifications/:id/read` — User: mark notification as read
- `PATCH /api/notifications/read-all` — User: mark all notifications as read

### Google Calendar Integration
- `GET /api/calendar/oauth/url` — Authenticated user: get Google Calendar consent URL
- `GET /api/calendar/oauth/callback` — Google OAuth callback target
- `GET /api/calendar/status` — Check user Google Calendar connection status
- `POST /api/calendar/disconnect` — Revoke and clear stored Google tokens

### Administration & Audit Center
- `POST /api/admin/doctors` — Admin: create a doctor account and profile
- `GET /api/admin/doctors` — Admin: list all doctors
- `PATCH /api/admin/doctors/:id` — Admin: update doctor profile and status
- `GET /api/admin/leave-requests` — Admin: list pending leave requests
- `PATCH /api/admin/leave-requests/:id` — Admin: approve or reject doctor leave request
- `POST /api/admin/doctors/:id/leave` — Admin: mark leave directly with auto-cancellations
- `GET /api/admin/analytics` — Admin: clinic performance and appointment analytics
- `GET /api/admin/audit-logs` — Admin: immutable, paginated security and compliance audit logs

### Health & Monitoring Probes
- `GET /health` / `GET /api/health` — Liveness probe (HTTP 200)
- `GET /ready` / `GET /api/ready` — Readiness probe (database connectivity check)

---

## 📂 Project Structure

```
healthcare-appointment-manager/
├── backend/
│   ├── prisma/
│   │   ├── migrations/            # PostgreSQL migration history
│   │   ├── schema.prisma          # Database schema (PostgreSQL / Supabase)
│   │   └── seed.js                # Seed script for demo accounts
│   ├── src/
│   │   ├── config/env.js          # Environment validation & loading
│   │   ├── jobs/reminders.js      # Cron worker for medication reminders & email retries
│   │   ├── middleware/
│   │   │   ├── auth.js            # JWT verification & role-based guards (RBAC)
│   │   │   ├── errorHandler.js    # Production error sanitization & request ID binding
│   │   │   ├── rateLimiter.js     # IP + Account-aware authentication rate limiter
│   │   │   └── security.js        # Helmet, CORS, and payload validation
│   │   ├── routes/
│   │   │   ├── admin.js           # Doctor onboarding, leave review, analytics, audit logs
│   │   │   ├── appointments.js    # 2-phase holds, bookings, cancellations, completions
│   │   │   ├── auth.js            # Register, login, verify email, Google OAuth
│   │   │   ├── calendar.js        # Google Calendar sync endpoints
│   │   │   ├── doctors.js         # Doctor search, slots, schedule management
│   │   │   ├── medicalHistory.js  # Patient chronological clinical timeline
│   │   │   └── notifications.js   # Notification feed & read state
│   │   ├── services/
│   │   │   ├── audit.js           # Immutable audit logging service
│   │   │   ├── calendar.js        # Google Calendar API integration
│   │   │   ├── email.js           # Nodemailer SMTP transport with retry queue
│   │   │   ├── leave.js           # Leave conflict resolution & auto-cancellation
│   │   │   ├── llm.js             # Google Gemini AI structured intake & summaries
│   │   │   └── notifications.js   # Idempotent notification creator
│   │   ├── utils/
│   │   │   ├── db.js              # PrismaClient singleton with test schema isolation
│   │   │   ├── logger.js          # Structured JSON logger with credential scrubbing
│   │   │   └── shutdown.js        # Graceful shutdown handler
│   │   ├── app.js                 # Express application definition
│   │   └── index.js               # Server entry point
│   ├── tests/                     # 16 automated test suites (165+ tests)
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── components/            # Navbar, Toast notifications, Modal dialogs
│   │   ├── context/AuthContext.jsx# React Authentication context & session storage
│   │   ├── pages/
│   │   │   ├── admin/             # Admin Dashboard, Audit Center
│   │   │   ├── doctor/            # Doctor Dashboard, Consultation Workspace, Schedule
│   │   │   ├── patient/           # Book Appointment, Appointments, Medical History, Medications, Profile
│   │   │   ├── Login.jsx          # Login view with role-based redirection & demo buttons
│   │   │   ├── Register.jsx       # Patient registration view
│   │   │   └── VerifyEmail.jsx    # Email token verification landing view
│   │   ├── api.js                 # Centralized native fetch client with JWT interceptors & error normalization
│   │   ├── App.jsx                # Router configuration & protected route guards
│   │   ├── main.jsx               # React DOM entry point
│   │   └── index.css              # Custom styling & design system tokens
│   ├── vite.config.js
│   └── package.json
├── SYSTEM_DESIGN.md               # Technical system design write-up
└── README.md                      # Project documentation
```

---

## 🚀 Deployment Guide

### Backend: Render Web Service
1. Create a **Web Service** on [Render](https://render.com) connected to this repository.
2. Set **Root Directory** to `backend`.
3. Set **Build Command** to: `npm install && npx prisma generate && npx prisma migrate deploy`
4. Set **Start Command** to: `npm start`
5. Configure Environment Variables in Render Dashboard matching `backend/.env.example` (`DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, `FRONTEND_URL`, etc.).

### Frontend: Render Static Site
1. Create a **Static Site** on [Render](https://render.com) connected to this repository.
2. Set **Root Directory** to `frontend`.
3. Set **Build Command** to: `npm install && npm run build`
4. Set **Publish Directory** to: `dist`
5. Add Environment Variable: `VITE_API_URL=https://vitalis-health-api.onrender.com/api`
6. Add a **Rewrite Rule** in Render Settings: `/*` → `/index.html` (Status: `200` rewrite for SPA routing).

### Database: Supabase PostgreSQL
1. Create a PostgreSQL project on [Supabase](https://supabase.com).
2. Copy the Connection Pooling URL (`port 6543`) into `DATABASE_URL`.
3. Copy the Direct Connection URL (`port 5432`) into `DIRECT_URL`.
4. Migrations will deploy automatically during backend build via `npx prisma migrate deploy`.
