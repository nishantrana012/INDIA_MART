# Issue Register Traceability (`docs/CHANGES.md`)

This document maps every issue ID from the Production Hardening Prompt to the git commit that implemented and tested the fix.

## Phase Commits

- **`638308d`** — Phase 1: Safety blockers (auth, signed private object storage, PII redaction, chunked agreement OCR, rate limits, XSS fix)
- **`5e7a306`** — Phase 2: Google Maps Platform (word-boundary geocoder, GeocodeCache, weekday peak/off-peak Routes API across 4 modes, 2-opt `.ics` visit routing, Google Maps/Leaflet UI, background jobs)
- **`fdfb22b`** — Phase 3: Ingestion & agent (Indian currency parser + preview confirmation, screenshot OCR, Claude tool-use chat orchestrator, multi-photo deduplication, rent fairness signal, persona-agnostic Eve)
- **`c700666`** — Phase 4: Messaging & notifications (WhatsApp Cloud API & Resend email dispatch on approval, inbound broker reply webhook, quiet hours preferences)
- **`7a0036b`** — Phase 5: Company layer (multi-tenant organizations, owner/agent/customer RBAC + consent gates, white-label branding, `next-intl` EN/HI/KN i18n, NPS feedback, human escalation tickets)
- **`7a6424f`** — Phase 6: Mobile PWA & quality (offline visit checklist + camera upload, Alembic migrations, request-ID JSON logs + API cost metering, DPDP export/delete, pinned requirements, Dockerfiles, GitHub Actions CI, Playwright E2E, `docs/RUNBOOK.md`)

---

## Mapping by Issue ID

### A. Maps, Location & Commute (`A1–A15`)

| ID | Commit | Summary of Fix |
|---|---|---|
| A1 | `5e7a306` | Word-boundary matching only in offline geocoder; deleted Bengaluru center fallback; `"Corridor Tech Park"` & unknown queries return `resolved: false` |
| A2 | `638308d`, `5e7a306` | Stored `geocode_status`, `geocode_provider`, `geocode_confidence`; unresolved listings excluded from commute/visits with `"Set Location"` prompt |
| A3 | `5e7a306` | Geocodes full address (`region=IN`) + supports interactive map pin picking |
| A4 | `5e7a306` | Added `GeocodeCache` DB table, rate limiter, Geoapify fallback, and background job queue for bulk CSV/JSON |
| A5 | `5e7a306` | Async `BackgroundJob` queue (`>10` listings), `CommuteCache` (12h TTL), `compute_route_matrix` helper |
| A6 | `5e7a306` | Explicit next-weekday `09:00`, `18:30`, `14:00` ISO departure timestamps (`TRAFFIC_AWARE_OPTIMAL`) via Google Routes API |
| A7 | `5e7a306` | Multi-mode commute (`DRIVE`, `TWO_WHEELER`, `TRANSIT`, `WALK`); deleted Bengaluru congestion table & fake cab fares |
| A8 | `5e7a306`, `fdfb22b` | City-agnostic commute & visit planner; city guidance moved to `backend/app/data/city_rules.json` |
| A9 | `5e7a306` | Travel-time nearest-neighbour + 2-opt tour planner with weekend dates, lunch break, 45-min non-overlapping slots (`8+` supported), navigation links, `.ics` export |
| A10 | `638308d` | Map popups built cleanly via `document.createElement` + `textContent` (eliminating stored XSS) |
| A11 | `5e7a306` | `@vis.gl/react-google-maps` map integration when `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` is configured |
| A12 | `5e7a306` | Google Places Nearby Search (`/api/maps/nearby`) for metro, transit, grocery, pharmacy, hospital |
| A13 | `5e7a306` | Address Validation API (`/api/maps/validate`) and Street View Static metadata |
| A14 | `5e7a306` | Structured error logging and explicit `degraded` / `unavailable` status instead of silent mock fallbacks |
| A15 | `5e7a306` | Removed `haversine * 1.25` distance multiplier from `commute_tools.py` |

### B. Security, Privacy & Reliability (`B1–B18`)

| ID | Commit | Summary of Fix |
|---|---|---|
| B1 | `638308d` | Added JWT authentication + rate limits (`slowapi`) to `/api/maps/*` and `/api/properties/*/image` |
| B2 | `638308d` | Private UUID object storage (`S3`/`R2` or local store) served via HMAC-signed URLs |
| B3 | `638308d` | Startup refuses in `ENVIRONMENT=production` when `FLATHUNT_AUTH_SECRET` < 32 chars |
| B4 | `638308d` | PyJWT 15-minute access token + DB-backed `RefreshToken` rotation in `httpOnly; SameSite=Lax` cookie + CSRF header |
| B5 | `638308d` | Demo user seeding restricted strictly to `ENVIRONMENT=development`; removed credentials from public docs |
| B6 | `638308d` | Public `/healthz` and `/api/health` return only `{"status": "ok"}`; diagnostics moved behind auth at `/api/readyz` |
| B7 | `638308d` | Startup rejects wildcard/empty `CORS_ORIGINS` in production |
| B8 | `638308d` | Rate limiting via `slowapi` (Redis-backed when `REDIS_URL` set) + 5-failure account lockout |
| B9 | `638308d` | Upload size caps, MIME magic-byte sniffing, PDF page caps, CSV row caps, 400 error handling |
| B10 | `7a6424f` | Enforced PostgreSQL in production + full Alembic migrations (`backend/alembic/`) |
| B11 | `638308d` | Removed `[:8000]` truncation; chunked all agreement pages (`CHUNK_CHAR_LIMIT=5500`) with page citations |
| B12 | `638308d` | Automatic OCR fallback (`Google Vision` / `Claude Vision`) when PyMuPDF text layer is empty |
| B13 | `638308d` | Aadhaar/PAN/phone PII redaction prior to AI prompts + HMAC-authenticated encryption at rest + retention window |
| B14 | `638308d`, `7a6424f` | 10-character minimum password, email verification & password reset tokens, DPDP JSON export & account deletion, consent checkbox |
| B15 | `fdfb22b` | Untrusted inputs wrapped in `<untrusted_data>` delimiters across Claude ingestion, agreements, and chat |
| B16 | `fdfb22b` | Configurable `ANTHROPIC_MODEL`, 15s timeouts, exponential backoff retries, structured logging |
| B17 | `7a6424f` | Exact pinned versions in `backend/requirements.txt`; separated `pytest` and `reportlab` into `requirements-dev.txt` |
| B18 | `638308d` | Removed committed `tsconfig.tsbuildinfo` and added `*.tsbuildinfo` to `.gitignore` |

### C. Data Ingestion & AI Quality (`C1–C10`)

| ID | Commit | Summary of Fix |
|---|---|---|
| C1 | `fdfb22b` | Indian currency parser (`Rs 1,20,000`, `1.2L`, `25k`, `token 5000`, `HSR`, `Indiranagar`), preview confirmation workflow before save |
| C2 | `fdfb22b` | Replaced hard-coded `B`/`E`/`G`/`10,000` keyword branches with Claude tool-use loop, persisted history, and user-scoped dynamic fallback |
| C3 | `fdfb22b` | Removed Arjun/Chandigarh/Bagmane persona and shared `FLATHUNT_AUTH_TOKEN` from Eve; added `get_user_profile` + per-session token extraction |
| C4 | `c700666` | Approved drafts dispatch over WhatsApp Cloud API or Resend Email; inbound replies webhook attaches to property message threads |
| C5 | `fdfb22b` | Claude multilingual drafting across 7 Indian languages with explicit `fallback_notice` when unavailable offline |
| C6 | `fdfb22b` | Added Claude Vision screenshot listing parser (`POST /api/listings/parse-screenshot`) |
| C7 | `fdfb22b` | Multi-photo `PropertyPhoto` storage, all-pairs pHash matching, optional Google Vision Web Detection |
| C8 | `fdfb22b` | Locality + BHK Rent Fairness indicator requiring `>= 5` anonymised samples (`"Not enough data"` state when fewer) |
| C9 | `fdfb22b` | Configurable `lease_months`, utilities, move-in cost, and `city_rules.json` state fares |
| C10 | `fdfb22b` | State-level tenancy & stamp-duty rules loaded from `city_rules.json` while keeping non-lawyer disclaimer |

### D. Product & Company Readiness (`D1–D10`)

| ID | Commit | Summary of Fix |
|---|---|---|
| D1 | `7a0036b` | Added `Organization`, `Membership` (`owner`/`agent`/`customer`), consent-checked Staff Console (`/console`), cross-org isolation, white-label branding |
| D2 | `c700666` | `NotificationPreference` opt-ins + IST quiet hours (`22:00–08:00`) + daily cron digest endpoint |
| D3 | `7a6424f` | PWA (`manifest.json`, `sw.js`), mobile bottom nav, offline visit checklist feedback queue, camera photo capture, share itinerary |
| D4 | `7a0036b` | `next-intl` UI internationalization with live English, Hindi, and Kannada switcher |
| D5 | `7a0036b` | In-chat thumbs up/down, post-relocation NPS (`FeedbackMetric`), and `/console` CSAT analytics |
| D6 | `7a6424f` | Request-ID structured JSON HTTP logging middleware + `ApiUsageEvent` cost ledger (`/api/console/usage`) |
| D7 | `7a6424f` | 14 backend pytest specs, Playwright E2E spec (`frontend/e2e/flathunt.spec.ts`), expanded Eve evals |
| D8 | `7a6424f` | Dockerfiles (`backend/Dockerfile`, `eve/Dockerfile`) and GitHub Actions CI (`.github/workflows/ci.yml`) |
| D9 | `7a6424f` | Added ARIA labels across mobile navigation and visit inputs, alt attributes across images, keyboard-accessible forms |
| D10 | `7a0036b` | `"Talk to a Human"` escalation button creates `SupportTicket`, pauses AI chat, and allows staff resolution in `/console` |
