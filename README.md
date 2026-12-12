# FlatHunt AI — Multi-City Tenant Relocation Assistant

FlatHunt AI is an autonomous, tenant-first relocation assistant built with **Next.js (App Router)**, **FastAPI**, **Claude (tool-use + vision)**, **Google Maps Platform**, and **Eve**.

Every tenant gets an isolated workspace with explicit human-in-the-loop safety gates before paying tokens, dispatching WhatsApp/email messages, or accepting rental agreements.

---

## Core Architecture

- **Frontend (`frontend/`)**: Next.js 16 App Router, TypeScript, Tailwind CSS, Recharts, Google Maps (`@vis.gl/react-google-maps` with Leaflet fallback), `next-intl` i18n (`en`, `hi`, `kn`), PWA service worker (`sw.js`) for offline visit checklists.
- **Backend (`backend/`)**: FastAPI, SQLAlchemy ORM, PostgreSQL (production) / SQLite (development), Alembic migrations, PyJWT short-lived tokens + `httpOnly` refresh cookies + CSRF protection, `slowapi` rate limiting, PyMuPDF + OCR PDF reader, ImageHash multi-photo deduplication, deterministic Indian currency & lease financial math.
- **Agent (`eve/`)**: Eve framework agent (`agent.ts`) with custom TypeScript tools, 5 specialised subagents (`listing_detective`, `agreement_reader`, `financial_analysis`, `commute_intelligence`, `weekend_visit_planner`), OpenAPI connection, schedules, skills, and evals.

---

## Implemented Safety & Production Controls

1. **Tenant Isolation & Company RBAC:** Scoped per `user_id` and `organization_id` (`owner`, `agent`, `customer` roles). Staff can inspect customer shortlists only when explicit customer consent is granted.
2. **Human-in-the-Loop Gates:** No token payments, outbound messages, or agreement acceptances occur without explicit tenant approval. Approved messages dispatch via Meta WhatsApp Cloud API or Resend Email, and inbound broker replies attach to property threads via webhooks.
3. **Truthful Commute & Financial Reporting:** Commutes use explicit morning (`09:00`), evening (`18:30`), and off-peak (`14:00`) `departureTime` calls with `TRAFFIC_AWARE_OPTIMAL` across `DRIVE`, `TWO_WHEELER`, `TRANSIT`, and `WALK`. Unresolved addresses return `unresolved`, and unconfigured APIs in production report `unavailable` (never fabricated mock numbers).
4. **Full Agreement Auditing & PII Redaction:** Multi-page PDFs (including scanned PDFs via OCR fallback) are chunked and analysed end-to-end with page citations; Aadhaar, PAN, and phone numbers are redacted before AI calls.
5. **DPDP Privacy Controls:** Password reset, email verification tokens, one-click JSON data export (`GET /api/privacy/export`), and full account deletion (`DELETE /api/privacy/account`).

---

## Setup & Local Development

### Environment Variables (Variable Names Only)

Copy `.env.example` into `backend/.env` and `frontend/.env.local` and supply secrets locally (never commit secret values):

- **Core Security & DB:** `ENVIRONMENT`, `FLATHUNT_AUTH_SECRET` (>= 32 chars in production), `FLATHUNT_CRON_SECRET`, `CORS_ORIGINS`, `DATABASE_URL`, `REDIS_URL`, `ALLOW_MOCK_FALLBACK`
- **AI & Vision:** `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `GOOGLE_CLOUD_VISION_API_KEY`, `GOOGLE_CLOUD_VISION_CREDENTIALS`
- **Google Maps Platform:** `GOOGLE_MAPS_SERVER_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`
- **Messaging & Notifications:** `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `EMAIL_API_KEY`, `EMAIL_FROM`, `VAPID_PRIVATE_KEY`
- **Storage & Monitoring:** `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_ENDPOINT_URL`, `SENTRY_DSN`
- **Frontend:** `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`, `NEXT_PUBLIC_ENVIRONMENT`

### 1. Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

Development demo workspace seeding is disabled when `ENVIRONMENT=production` (see `app/services/seed_service.py`). Run development seeding only locally via `POST /api/auth/seed-demo` after creating a development account.

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:3000`.

### 3. Eve Agent

```bash
cd eve
npm install
npm run typecheck
npm run build
```

---

## Testing & Verification

```bash
# Backend unit & integration tests (all phases)
cd backend && ./.venv/bin/pytest -v

# Frontend static checks & production build
cd frontend && npx tsc --noEmit && npm run lint && npm run build

# End-to-End Playwright test (with backend on :8000 & frontend on :3000)
cd frontend && npx playwright test

# Eve TypeScript validation & bundle
cd eve && npm run typecheck && npm run build
```

---

## Deployment

- **Frontend (Vercel):** Deploy `frontend/` with `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`.
- **Backend (Render / Container):** Build `backend/Dockerfile` with `ENVIRONMENT=production`, Postgres `DATABASE_URL`, `REDIS_URL`, strong `FLATHUNT_AUTH_SECRET`, explicit `CORS_ORIGINS`, and `ALLOW_MOCK_FALLBACK=false`. The container runs `alembic upgrade head` before booting `uvicorn`.
- **Eve Runtime:** Build `eve/Dockerfile` pointing `FLATHUNT_API_URL` to your deployed backend.

See [`docs/RUNBOOK.md`](docs/RUNBOOK.md) for key rotation, quota alerts, backup/restore drills, and incident response, and [`docs/CHANGES.md`](docs/CHANGES.md) for issue-to-commit traceability.
# INDIA_MART
# INDIA_MART
