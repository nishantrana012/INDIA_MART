# FlatHunt AI — Eve Relocation Agent (Problem 36: The Flat Hunt)

FlatHunt AI is an autonomous, tenant-first relocation agent built with **Eve** (`eve/`) and backed by a **FastAPI + Next.js** decision platform. It helps anyone relocating to a new city cut through 100+ noisy portal/WhatsApp listings, duplicate photos, disguised brokers, inflated commute claims, token scams, and one-sided rental agreements — while keeping all payments, outbound messages, and contract acceptances strictly behind human-in-the-loop approval.

---

## Why FlatHunt AI & What It Solves

Relocating tenants face three traps simultaneously:
1. **Listing Noise & Fraud:** 143+ saved listings across portals and broker WhatsApp groups with duplicated photos, 40-day-old bait posts, brokers posing as direct owners, and hidden tenant restrictions (`"No bachelors"`, `"Veg only"`).
2. **Hidden Financial & Commute Reality:** Deposits up to 10 months (`₹2,80,000`), `"maintenance as applicable"`, flat 2-month painting deductions, staggered flatmate move-in cash crunch (solo Month 1 before a roommate joins in Month 2), and `"10 mins from tech park"` claims that take 45+ minutes in peak traffic.
3. **Fine Print & Pressure Tactics:** Urgent `"pay ₹10,000 token today"` pressure and contradictory rental agreements (11-month lock-in paired with 1-month notice + mid-term 10% rent hike).

---

## Eve Features Used & Why

| Eve Feature | Where Used | Why It Fits Problem 36 |
| --- | --- | --- |
| **Root Agent & Context** | `agent/agent.ts`, `agent/instructions.md` | Enforces tenant-first judgement, loads `get_user_profile` before assuming any city/budget, and routes approval policies. |
| **5 Specialized Subagents** | `agent/subagents/*` | Isolates `listing_detective`, `financial_analysis`, `agreement_reader`, `commute_intelligence`, and `weekend_visit_planner` cleanly. |
| **Workflow & Custom Tools** | `agent/tools/*.ts`, `agent/lib/offline_engine.ts` | Works seamlessly **both** connected to FastAPI **and standalone offline**: deterministic lease & staggered flatmate math (`calculate_rental_cost`), duplicate & risk scanning (`detect_duplicate_listings`, `analyse_listing`), clause extraction (`extract_agreement_clauses`), durable token gate (`request_token_verification`), and multilingual HITL drafting (`send_broker_message`). |
| **Human-in-the-Loop Approvals** | `agent/tools/request_token_verification.ts`, `send_broker_message.ts`, `agent/agent.ts` | Uses `defineWorkflowTool` + `ctx.ask()` and `always()` approval so zero rupees or broker replies ever leave without explicit tenant sign-off. |
| **OpenAPI Connection** | `agent/connections/flathunt-api.ts` | Connects Eve to the FastAPI persistence, ImageHash, PyMuPDF, Google/OSRM routing, and visit-planner endpoints with scoped bearer auth and `userApproval()` on decisions. |
| **Domain Skills** | `agent/skills/*` | Lazy-loaded Indian city norms (`deposit-and-brokerage`), inspection checklists (`property-inspection`), ownership KYC (`tenant-verification`), and clause red flags (`rental-agreement-red-flags`). |
| **Schedules** | `agent/schedules/daily_listing_review.ts` | Daily 08:00 AM `Asia/Kolkata` sweep to catch newly stale (>30 day) listings and pending verification gates. |
| **Channels** | `agent/channels/eve.ts` | Exposes HTTP/streaming agent sessions with OIDC/local-dev auth (strictly blocking unauthenticated `none()` in production). |
| **Evals** | `evals/*.eval.ts` | Verifies profile loading, Arjun's A–G triage & duplicate detection, Agreement F lock-in/notice contradictions, flatmate Month-2 split, token HITL blocking, and prompt-injection defense. |

---

## How to Run Locally

### 1. Standalone Eve Agent
```bash
cd eve
npm install
cp .env.example .env.local
# Add ANTHROPIC_API_KEY in .env.local
npm run typecheck
npm run build
npx eve dev
```

### 2. Full Stack (Eve + FastAPI Backend + Next.js Delivery-Style Map UI)
```bash
# Terminal 1: FastAPI Backend
cd backend
python -m venv .venv
# Activate .venv, then:
pip install -r requirements.txt
alembic upgrade head
uvicorn app.main:app --reload --port 8000

# Terminal 2: Next.js Frontend
cd frontend
npm install
npm run dev

# Terminal 3: Eve Agent
cd eve
npx eve dev
```

### 3. Run Evaluations
```bash
cd eve
npm run eval
```

---

## Environment Variables (Names Only)

- `ANTHROPIC_API_KEY` — Claude model access for Eve & FastAPI orchestrator
- `ANTHROPIC_MODEL` — Optional model override (defaults to `claude-sonnet-4-20250514`)
- `FLATHUNT_API_URL` — FastAPI backend base URL (default `http://127.0.0.1:8000`)
- `FLATHUNT_API_KEY` — Optional bearer token for authenticating OpenAPI & tool calls to the backend

---

## Example Conversations

### Example 1: Triaging Listings B, D, C & Token Pressure (Listing G)
> **User:** I'm moving from Chandigarh to Bengaluru with a ₹30,000 budget for a 2BHK with a college friend joining next month. Listings B (₹28k, 10-mo deposit) and D (₹27.5k WhatsApp, "one owner flat, 1-mo brokerage") have the exact same photos. Listing C (₹26k) says "No bachelors. Veg only." And Listing G's broker wants ₹10,000 token today. What should I do?
>
> **FlatHunt AI:**
> - **B vs D (Suspected Duplicate):** Identical photos indicate both ads show the same unit, which does **not** prove either sender is the genuine owner. Listing B demands ₹2,80,000 (10 months' rent) upfront, while D claims "one owner flat" yet charges ₹27,500 brokerage. Verify the original electricity bill/tax receipt and owner ID in person before paying anyone.
> - **Listing C (Warning, Not Auto-Dropped):** C fits your budget and is direct-owner (₹0 brokerage), but carries `"Family preferred. Veg only. No bachelors"`. I kept it visible with an explicit restriction warning so you can confirm flexibility before spending weekend travel time.
> - **Listing G (PAYMENT GATE TRIGGERED):** *WARNING: PAYMENT REQUEST REQUIRES VERIFICATION.* Listing G was posted 40 days ago with an ambiguous `"1st"` move-in date and ₹10,000 token demand. **Do not pay today.** I have prepared a polite refusal asking for a weekend visit and written terms — approve before sending.

### Example 2: Explaining Agreement F & Staggered Flatmate Cost
> **User:** Landlord sent Agreement F for Listing E (₹27,000 rent, ₹1,35,000 deposit): 11-month lock-in, 1-month notice, 10% rent revision after 6 months, and 2 months' painting deduction. Also my friend joins in Month 2.
>
> **FlatHunt AI:** *(Disclaimer: I am an informational assistant, not a lawyer.)*
> - **Lock-in + Notice Contradiction (HIGH RISK):** Because the lock-in spans the entire 11-month lease, the "1-month notice" clause gives you **zero penalty-free exit window**. Counter-propose a 6-month mutual lock-in with 1-month mutual notice thereafter.
> - **10% Mid-Term Hike & 2-Month Painting Deduction (HIGH RISK):** Standard 11-month leases keep rent fixed until renewal, and flat 2-month painting deductions (₹54,000) penalize normal wear and tear. Counter with invoice-backed painting capped at 1 month's rent.
> - **Staggered Flatmate Cashflow:** Expect **₹1,62,000+ upfront** in Month 1 alone (rent + 5-month deposit + unspecified maintenance) before your friend joins in Month 2, after which your recurring split drops to ~₹13,500/month + half of maintenance.

---

## Packaging for Submission (`.zip`)

When creating the submission `.zip` of `eve/`, exclude generated/local folders:
- `node_modules/`
- `.eve/`
- `.output/`
- `.env.local`
