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

