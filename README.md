# Krikbuzz Live

Mobile-first, realtime cricket match centre built for AccioJob India AI Open Round 2. See [PROJECT_SPEC.md](./PROJECT_SPEC.md) for the full specification and [AI_HANDOFF.md](./AI_HANDOFF.md) for coordination rules.

## Local Setup

### Prerequisites
- Node.js `v26.15.1` (verified) and npm `11.21.3`
- Neon PostgreSQL database (Singapore region) — no local PostgreSQL or Docker required
- A separate Neon `test` branch for running integration tests

> **Windows PowerShell note:** If PowerShell blocks `npm.ps1` due to execution policy, use `npm.cmd` and `npx.cmd` instead of `npm` and `npx`.

### Steps
1. Install dependencies:
   ```powershell
   npm.cmd install
   ```
2. Copy `.env.example` to `.env` and fill in your real Neon connection strings and secrets (never commit `.env`):
   ```powershell
   Copy-Item .env.example .env
   ```
3. *(Pending next Milestone 1 step)* Generate Prisma client, apply migrations, and seed the database.

## Environment Variables
| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP/WebSocket port (default `4000`) |
| `NODE_ENV` | `development`, `test`, or `production` |
| `CORS_ORIGIN` | Allowed frontend origin |
| `DATABASE_URL` | Neon pooled PostgreSQL connection string (`-pooler` host, `sslmode=require`) |
| `DIRECT_URL` | Neon direct PostgreSQL connection string for Prisma migrations |
| `TEST_DATABASE_URL` | Neon `test` branch pooled URL for integration tests |
| `TEST_DIRECT_URL` | Neon `test` branch direct URL for test migrations |
| `JWT_SECRET` | Secret used to sign Bearer JWT tokens |
| `JWT_EXPIRES_IN` | Token lifetime (default `24h`) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | Seeded admin account (Milestone 1 seeding step) |
| `DEMO_FAN_EMAIL` / `DEMO_FAN_PASSWORD` / `DEMO_FAN_NAME` | Seeded fan account (Milestone 1 seeding step) |
| `GEMINI_API_KEY` | Server-side Gemini API key (Milestone 5) |

## Deployment Strategy (Planned)
- **Database:** Neon PostgreSQL (`Krickbuzz - live`, Singapore region, free plan). Historical ball records will not be deleted without explicit approval.
- **Hosting:** Railway Free/Trial tier for now (no paid plan activated yet). Free-tier credit/compute limits and Neon 100 CU-hours/1 GB monthly caps will be monitored before January 31.

## Test Login Instructions
To be finalized after database seeding is approved and run. Do not commit real credentials here.

## Feature Status
- [ ] Milestone 1: Foundation (in progress — repo/config scaffolded; schema, migrations, seed, endpoints, and tests pending)
- [ ] Milestone 2: Simulator & scoring (`demo`, <=3s gap including looping)
- [ ] Milestone 3: WebSocket fan-out & `since` replay
- [ ] Milestone 4: Predictions (lock on first delivery incl. wides/no-balls) & leaderboard
- [ ] Milestone 5: Chat, moderation & grounded AI
- [ ] Milestone 6: Interactive spectator stadium UI
- [ ] Milestone 7: Deployment verification & final docs

## AI Usage Log
- **Google Antigravity (primary implementer):** Spec document cleanup (`PROJECT_SPEC.md`, `AI_HANDOFF.md`), Milestone 1 planning, repository initialization, and configuration scaffolding.
