# Project Logs & Notes

This file tracks all setup steps, changes, and important project information for **neverskip**.

---

## Log Entries

### 1. Connected to Wrangler
- **Date:** 2026-12-22
- **CLI:** `wrangler` v4.176.2 (installed globally via `npm install -g wrangler`)
- **Account:** `Shravan.krish23@gmail.com's Account`
- **Account ID:** `b557f4f02a4b814743c93b334217bcb7`
- **Email:** `shravan.krish23@gmail.com`
- **Auth Method:** OAuth Token (`C:\Users\shrav\AppData\Roaming\xdg.config\.wrangler\config\default.toml`)

### 2. Connected to GitHub
- **Date:** 2026-12-22
- **Repository:** `https://github.com/shravankrish23-sys/neverskip.git`
- **Remote:** `origin`
- **Local Workspace:** `d:\neverskip`
- **Notes:** Initialized local Git repository, linked `origin` remote, and created `logs.md` to track ongoing project changes.

### 3. Created Cloudflare Worker Backend (`/backend`) & D1 Database (`neverskip-db`)
- **Date:** 2026-12-22
- **Stack:** Cloudflare Workers, Hono, TypeScript, Cloudflare D1 (SQLite)
- **Deployed Worker URL:** `https://neverskip-backend.shravan-krish23.workers.dev`
- **Worker Version ID:** `0ccfa8bc-c3b2-4dc7-b02a-23d221310f2f`
- **D1 Database:** `neverskip-db` (ID: `9559ad36-06f5-4cd8-905b-06f60f37dee4`, Region: `APAC`, Binding: `DB`)
- **Database Schema (`backend/schema.sql`):**
  - Tables: `leads`, `messages`, `templates`, `settings`
  - Seeded settings: `cooldown_days = '7'`, `followup_hours = '4'`, `whatsapp_api_version = 'v27.0'`
  - Seeded template slots (inactive until configured): `MISSED_CALL`, `RECEIVED_CALL`, `FOLLOW_UP`
  - Applied to both local (`--local`) and remote (`--remote`) D1 instances
- **API Endpoints (`backend/src/index.ts`):**
  - `GET /api/health` (public D1 health check — verified `{"ok":true,"db":"connected"}`)
  - `POST /api/call-event` (E.164 normalization, spam/cooldown guard, Meta Graph API template send, lead upsert & message log)
  - `GET /webhook/whatsapp` & `POST /webhook/whatsapp` (Meta webhook verification, inbound reply -> `HOT` lead + `has_replied = 1`, delivery status updates)
  - `GET /api/dashboard` (counts for `total_sent`, `followup_due`, `hot`, `converted`, `cold`)
  - `GET /api/leads`, `GET /api/leads/:id/messages`, `POST /api/leads/:id/followup`, `PATCH /api/leads/:id/status`
  - `GET /api/settings`, `PUT /api/settings`
- **Auth & Secrets:**
  - Protected `/api/*` (except `/api/health`) with `x-api-key` (`APP_API_KEY`)
  - Added `.dev.vars` template in `backend/.dev.vars` and ignored `.dev.vars`, `node_modules/`, and `.wrangler/` in `.gitignore`
  - Note: Production secrets (`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WEBHOOK_VERIFY_TOKEN`, `APP_API_KEY`) must be set via `wrangler secret put <NAME>` before calling WhatsApp/authenticated endpoints in production.

### 4. Diagnosed & Updated Meta Webhook Verification (`/webhook/whatsapp`)
- **Date:** 2026-12-22
- **Worker Version ID:** `3a59d3a9-4b3f-4b97-9053-4352e22e954c`
- **Root Cause Found:** `npx wrangler secret list` returned `[]` — none of the 4 Cloudflare Worker secrets (`WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `APP_API_KEY`) were configured on the deployed Worker yet.
- **Code Update (`backend/src/index.ts`):** Updated `GET /webhook/whatsapp` to parse query params via `new URL(c.req.url).searchParams`, trim `hub.verify_token` and `WEBHOOK_VERIFY_TOKEN`, and log a safe diagnostic JSON line (method, `mode`, `tokenMatched`, `hasChallenge`) without logging any token value.
- **Verification:** Redeployed Worker and confirmed `GET /webhook/whatsapp` with a dummy wrong token returns `HTTP/1.1 403 Forbidden`.
- **Secrets Configured:** Uploaded `WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_PHONE_ID`, and `WHATSAPP_TOKEN` to `neverskip-backend` via `wrangler secret put` (confirmed via `npx wrangler secret list`), and verified the live `GET /webhook/whatsapp` handshake returns `HTTP/1.1 200 OK` with plain-text `hub.challenge` (`APP_API_KEY` still needs to be set via `wrangler secret put APP_API_KEY` for `/api/*`).

### 5. Verified Live Meta Webhook Ingestion (`POST /webhook/whatsapp` -> D1)
- **Date:** 2026-12-22
- **End-to-End Test:**
  - Verified `POST /webhook/whatsapp` with a sample payload (`+919591231741`, `wamid.test123`) returning `200 OK` (`{"ok":true}`) and persisting to `neverskip-db`.
  - Confirmed Meta's live **Test** webhook event (`+16315551181`, `"test user name"`, `wa_message_id: "ABGGFlA5Fpa"`, `"this is a text message"`) arrived at `2026-12-22T13:38:36.949Z` and was saved to `leads` (`status: HOT`, `has_replied: 1`) and `messages` (`direction: INBOUND`, `delivery_status: received`) in remote `neverskip-db`.
  - Confirmed real WhatsApp message from phone (`+919591231741`, `messages.id: 3`, `"Hi antigravity this message from my phone"`) arrived via Meta Webhook at `2026-12-22T13:52:20.070Z` and persisted to remote `neverskip-db`.


