# Krikbuzz Live | Master Project Specification

Version: 1.0 | Planning reference: 24 December 2026 | Deadline: 27 December 2026, 11:59 PM IST

## 1. Mission and non-negotiables
Build a mobile-first, live cricket match centre for AccioJob India AI Open Round 2. The signature experience is a photorealistic cricket stadium viewed from a spectator seat, with subtle clickable stadium elements rather than a conventional dashboard. Deliver a reliable, deployed application first; the stadium must not compromise API correctness, accessibility, or realtime latency.

**Source hierarchy:** (1) AccioJob problem statement and submission screenshots supplied by participant; (2) this document's design decisions; (3) implementation suggestions. If these conflict, follow the competition contract and flag the conflict.

## 2. Competition and submission
- Solo build; any stack and any AI tools permitted.
- Deadline: Sunday, 27 Dec 2026, 11:59 PM IST.
- Evaluation: 50% working project, 50% technical walkthrough; engineering checklist totals 100 points, plus up to 30 bonus points.
- Submit a public GitHub repository created after 21 Dec, 12 AM, with commits across the build period; a public working live URL that remains available until 31 January; and a three-line description.
- Include README.md with setup, `.env.example`, test login instructions, feature status, and honest AI usage log; ARCHITECTURE.md with architecture diagram, data model, trade-offs.
- No secrets in repository or git history. Verify public URL in incognito. Submission links lock once submitted.

## 3. Mandatory requirements and points
### M1 Auth and roles (10)
- Sign up and log in; bearer token auth; fan/admin roles enforced on server. Signup must not allow self-assignment of admin. Admin-only simulation endpoint.
### M2 Ball feed and scoring (12)
- Every delivery persisted with strictly increasing integer `seq` per match. Maintain score runs, wickets, legal-ball overs and run rate correctly after every delivery. Wides/no-balls do not advance legal-ball count. Store enough data to reconstruct the score deterministically.
### M3 Realtime and replay (20)
- WebSocket broadcasts each ball to all connected fans of that match within 1 second (test: 50 simultaneous clients). Client reconnects with last seen seq; server sends every missing ball in order before live balls, with no gaps or duplicates. Race-free handoff from replay to live stream; client deduplicates by seq.
### M4 Predictions (15)
- One prediction per fan per innings/over, before that over begins; bucket must be exactly `0-5`, `6-10`, or `11+`. Lock atomically on the first delivery of an over, even if that delivery is a wide or no-ball. Score after over completes: +10 exact, +3 adjacent, 0 otherwise. Maintain live leaderboard; prevent duplicate submissions and double scoring with database constraints/transactions.
### M5 Chat (10)
- Match-scoped persisted chat and realtime delivery. Per-user rate limit: max 5 messages in rolling 10 seconds. AI moderation blocks abusive text with HTTP 422. Failures of the moderation service need an explicit, documented safe policy.
### M6 AI (18)
- One AI-generated commentary line per ball, using only that ball's data, asynchronously so it never blocks ball persistence or WebSocket delivery. AI failure must not stop the match.
- Ask the Match answers only from persisted match data. Compute stats deterministically in backend and provide the facts to LLM; never ask LLM to invent numbers. Refuse questions unsupported by data. Use AI moderation for chat.
### M7 Product quality (engineering category)
- Mobile-first responsive UI, loading/empty/error/offline/reconnect states, keyboard support, screen-reader labels, readable contrast and tap targets.

## 4. Good-to-have and bonus
- G1: Redis pub/sub across two WebSocket server instances.
- G2: AI innings summary with three highlights when innings ends.
- Bonus: wicket push notifications; offline scorecard PWA; voice Ask the Match.
- Never implement bonus at the expense of mandatory contract tests.

## 5. Exact API contract
- `GET /api/health` -> `{"status":"ok"}`.
- `POST /api/auth/signup` body `{email,password,name}` -> `{token,user}`.
- `POST /api/auth/login` body `{email,password}` -> `{token,user}`.
- `GET /api/matches` -> list of matches (document chosen list schema).
- `GET /api/matches/:id/balls?since=<seq>` -> `{ "balls": [...] }`, only balls with `seq > since`, ascending.
- `WS /ws?matchId=<id>&since=<seq>` -> each ball message JSON includes `{"type":"ball","seq":<increasing integer>, ...}`; missed balls replay before live.
- `POST /api/matches/:id/predictions` body `{innings,over,bucket}`; buckets exactly `0-5`, `6-10`, `11+`.
- `GET /api/matches/:id/leaderboard`.
- `POST /api/matches/:id/chat` body `{text}`; abusive content returns 422.
- `POST /api/matches/:id/ask` body `{question}` -> `{ "answer": "..." }`.
- `POST /api/matches/:id/simulate` -> admin only.
- Authenticated operations require `Authorization: Bearer <token>`; document which read endpoints are public.
- Do not rename paths, request fields, or required response keys. Use correct HTTP status codes for errors.

## 6. Simulator
- Match ID exactly `demo`; always-live demo emits at least one delivery every 3 seconds, indefinitely. The simulator must never introduce a gap longer than three seconds between deliveries, including across innings transitions and when resetting/looping.
- Only one active simulator writer per match. Persist before broadcast; ensure monotonic seq across loops/restarts. Model wickets, extras, legal deliveries, strike rotation, overs and innings transitions consistently. Persist state for process restart.
- WebSocket fan-out must not wait on commentary generation or moderation.

## 7. Proposed implementation stack (choices, NOT competition mandates)
- Frontend: React + TypeScript + Vite, Tailwind CSS.
- Stadium: responsive photorealistic backdrop with positioned interactive hotspots first; optional Three.js / React Three Fiber enhancement only after core passes tests. Do not pretend a flat image is full 3D.
- Backend: Node.js + TypeScript + Express; WebSocket library `ws` at exact `/ws` path.
- Database: Neon PostgreSQL (Singapore region, project `Krickbuzz - live`, free plan) + Prisma; transactions and unique indexes. Keep database credentials strictly in environment variables, never in Git.
- LLM: Gemini API via server-side adapter, with retries/timeouts and explicit safe fallback. Never expose API key to browser.
- Tests: Vitest (unit/integration), Playwright (UI), custom WebSocket 50-client latency/replay harness.
- Deployment: Railway is the preferred hosting platform, subject to free-tier suitability for a persistent WebSocket + continuously running simulator service (auto-sleep, $5 credit cap, and Neon 100 CU-hours/1 GB monthly free limits must be monitored through Jan 31); document service restart behavior. Do not assume static/serverless hosting can run the simulator forever.
- Local tooling note: Node.js `v26.15.1` / npm `11.21.3` on Windows PowerShell; use `npm.cmd` if PowerShell execution policy blocks `npm`.
- Redis optional after single-instance success.

## 8. Suggested data model
- User(id, email unique, passwordHash, name, role, createdAt).
- Match(id, teams, status, currentInnings, nextSeq, loopCount, simulator state, timestamps).
- Player(id, teamId, name, role); Team(id, name, crest/colors); MatchPlayer(matchId, playerId, playingXI).
- Ball(id, matchId, seq, loopNumber, innings, over, ballInOver, legal, runsBat, extrasType, extrasRuns, totalRuns, wicket, strikerId, nonStrikerId, bowlerId, timestamp, commentary nullable). Unique(matchId,seq). Index(matchId,loopNumber,innings,over).
- Prediction(id, matchId, loopNumber, userId, innings, over, bucket, points, scoredAt). Unique(matchId,loopNumber,userId,innings,over). Index(matchId,loopNumber,innings,over) and Index(matchId,userId). `loopNumber` is derived server-side from `Match.loopCount` (the public API request body remains `{innings,over,bucket}`). Leaderboard sums points cumulatively across loops for a match unless changed explicitly.
- ChatMessage(id, matchId, userId, text, createdAt, moderationStatus).
- Prefer computed/replayable scorecard, with optional cached aggregate updated in same transaction.

## 9. Signature interactive stadium: user-owned design
- A realistic, cheerful cricket stadium from a fixed spectator seat, with look-around and zoom (no walking outside). No national flags. Natural lighting and restrained interface; no floating player labels or glowing circles in default view.
- Stadium giant screen shows live score continuously; discreet match selector changes match context. Do not place a ticket booth inside the stadium.
- Click striker -> batting stats; bowler -> bowling stats; umpire -> full scorecard; pavilion connected to ground -> playing XI and player records; commentary box -> ball-by-ball feed; subtle controls/stands -> predictions, chat, leaderboard, Ask the Match.
- Correct cricket positioning is mandatory for visual credibility: 11 fielding players including bowler and wicketkeeper, two batters at opposite ends, two on-field umpires. Striker faces bowler, wicketkeeper behind striker's stumps, non-striker near bowler's end, bowler approaches from behind non-striker's end. Place fielders intentionally; do not rely on image generation for precise geometry.
- Small-screen fallback: accessible list/buttons for every interactive hotspot, even if stadium pan/zoom is unavailable. Score and core actions must remain usable without 3D.
- Use fictional teams and original crests. Avoid copying real logos, flags or copyrighted assets.

## 10. Architecture invariants and testing
1. Database transaction commits ball and score before any broadcast.
2. Replay/live cutover: subscribe or buffer live messages while querying missed rows; emit in seq order, dedupe; test with balls generated during reconnect.
3. No LLM request on critical scoring or broadcast path.
4. All numeric Q&A answers come from deterministic backend queries, never from model memory.
5. Prediction lock and scoring enforce unique constraints and idempotency.
6. Chat rate limiting and role checks happen server-side.
7. Test: health exact JSON; auth and role denial; ball seq and replay; wides/no-balls; 50 concurrent WS clients <=1s; prediction boundaries/locking/adjacency; chat 5/10s and 422; Q&A refusal; mobile and keyboard usability.
8. Include `.env.example` without secrets, automated scripts, deployment verification and AI usage log.

## 11. Build priority and timebox
- Dec 24: repo, API skeleton, DB, auth, deterministic simulator and scoring.
- Dec 25: WebSocket replay/fan-out, predictions, leaderboard, chat.
- Dec 26: AI adapter, grounded Ask, moderation, stadium UI, deployment.
- Dec 27: load/reconnect tests, accessibility, docs, fixes, walkthrough, submission.
- Prioritize working deployed contract over 3D polish. If time is short, use realistic static stadium with interactive hotspots and document 3D as future enhancement.

## 12. Walkthrough preparation
Be ready to demonstrate: replay after disconnection with last seq; how score is computed including legal balls; grounded AI answers/refusals; prediction locking and atomic scoring; 50-client load; what bottlenecks appear at 100,000 fans (connections, DB reads, fan-out, LLM quota) and scaling design (Redis pub/sub, sharding, backpressure, caching). State limitations honestly.

## 13. Definition of done
A feature is DONE only when code is committed, tests executed with results recorded, deployed behavior verified if applicable, documentation updated, and owner can explain its operation. Never mark generated code as tested without running tests.
