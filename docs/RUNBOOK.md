# FlatHunt AI — Operations Runbook

## 1. Secret & Key Rotation

Rotate sensitive keys immediately if suspected leaked or every 90 days:

1. **Authentication Secret (`FLATHUNT_AUTH_SECRET`):**
   - Generate a 64-byte hex secret (`openssl rand -hex 32`).
   - Rolling update on backend host causes existing 15-minute access tokens and active refresh sessions to require fresh sign-in.
2. **Anthropic API Key (`ANTHROPIC_API_KEY`):**
   - Generate replacement key in Anthropic Console, update deployment secrets, verify `GET /api/readyz` reports `claude_configured: true`, revoke old key.
3. **Google Maps Platform Keys:**
   - **Server key (`GOOGLE_MAPS_SERVER_KEY`):** Restrict in Google Cloud Console by server outbound IP and enable only Geocoding API, Places API (New), Routes API, Address Validation API, Street View Static API.
   - **Browser key (`NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`):** Restrict strictly by HTTP referrer (`https://your-domain.com/*`) and enable only Maps JavaScript API & Places JS.
4. **WhatsApp Cloud API (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`):**
   - Update permanent System User token in Meta Business Manager and re-verify `GET /api/webhooks/whatsapp`.

## 2. Quota & Cost Alerts

- Configure daily budget alerts in Google Cloud Billing (`50%`, `80%`, `100%`) and Anthropic Workspace usage limits.
- Inspect organization-level API call volume and estimated INR cost at `GET /api/console/usage` (or `/console` -> **API Cost & Usage Metering**).
- Geocoding results are persisted in `geocode_cache` and Routes matrices in `commute_cache` (12-hour TTL) to prevent duplicate billing.

## 3. PostgreSQL Backups & Restore Drills

- **Daily Automated Backup:**
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --no-owner > flathunt_$(date +%F).dump
  ```
- **Monthly Restore Drill (Staging):**
  ```bash
  pg_restore --clean --if-exists --dbname="$STAGING_DATABASE_URL" flathunt_YYYY-MM-DD.dump
  alembic upgrade head
  ```
- Confirm row counts across `users`, `properties`, `rental_agreements`, and `approval_records` after restore.

## 4. Database Migrations (Alembic)

- Never rely on `create_all` in production (`ENVIRONMENT=production`).
- Before rolling out new backend code:
  ```bash
  cd backend
  alembic upgrade head
  ```

## 5. Incident Response & Degraded Modes

- **Health vs Readiness:**
  - Public liveness probe: `GET /healthz` (`200 {"status": "ok"}`, zero PII or row counts).
  - Authenticated diagnostics: `GET /api/readyz`.
- **External API Outage:**
  - When Google Maps or Anthropic fails or exceeds timeout (`15s`), responses return structured `degraded` / `unavailable` status rather than silent mock numbers in production (`ALLOW_MOCK_FALLBACK=false`).
  - Inspect Sentry dashboard (`SENTRY_DSN`) and JSON HTTP logs filtered by `X-Request-ID`.
- **Human Escalation / Agent Pause:**
  - Customer disputes (`POST /api/support/escalate`) set `agent_paused=True`. Team staff resolve and resume automated chat from `/console`.
