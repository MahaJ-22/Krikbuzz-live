# Krikbuzz Live | AI Handoff and Coordination Protocol

Version: 1.0 | Read `PROJECT_SPEC.md` before any implementation.

## Purpose
All AI tools share one requirements source and one code owner. Do not independently reinterpret the competition contract. Work in small verifiable increments and preserve the participant's original stadium vision.

## Team responsibilities
### Google Antigravity: PRIMARY IMPLEMENTER
- Owns repository modifications, installation, app development, integration, running tests, Git commits (with participant approval), and deployment preparation.
- Implement one scoped milestone at a time. Before edits: list files, approach, acceptance tests, risks. After edits: list exact files changed, commands run, pass/fail evidence, unresolved issues and next task.
- Never claim tests passed unless actually run. Never create secret-bearing files in Git. Ask before destructive operations, credential use, production deployment or costly API actions.
- Treat Claude review as findings, not unquestionable instructions. Fix verified issues only.

### Claude (regular chat, not Claude Code): INDEPENDENT REVIEWER
- Review architecture, API contract, algorithm edge cases, security, concurrency, tests and clarity.
- Receive only specific code snippets/files, implementation summary, failing test output, and relevant spec sections. Return findings ranked Critical/High/Medium/Low, with file/line evidence, reproduction and suggested fix.
- Do NOT act as code owner; do not claim to have run code or accessed repository unless explicitly provided. Avoid redesigning UI without participant request.

### Microsoft Copilot: COORDINATOR / TUTOR
- Maintain requirement traceability, prompt drafting, milestone prioritization, QA checklist, architecture explanations and interview rehearsal.
- Help participant interpret Antigravity outputs and Claude findings; update handoff instructions when decisions change.
- Do not claim access to live local code, tests or deployment without evidence supplied by participant.

### Cursor: BACKUP ONLY
- Not active by default. If Antigravity quota is exhausted, participant may explicitly authorize Cursor for one bounded task on a new Git branch or isolated copy. Never have Cursor and Antigravity edit the same working tree simultaneously. Merge only after review/tests.

### Gemini API: APPLICATION RUNTIME SERVICE
- Used by backend for asynchronous ball commentary, grounded Q&A and moderation. It is not a coding agent or a source of authoritative match statistics. API keys stay server-side.

### Participant: PRODUCT OWNER
- Owns design decisions, credentials, GitHub and deployment accounts, review/acceptance of work, final submission and truthful walkthrough. No AI may assert personal understanding on participant's behalf.

## Rules for all AI agents
1. Read PROJECT_SPEC.md and this file first; competition contract takes precedence over stylistic choices.
2. Never rename required API paths/keys or `demo` match ID.
3. Core scoring, replay and realtime delivery must be deterministic and independent of LLM latency.
4. Use minimal scoped changes; never silently replace the stadium concept with a conventional dashboard.
5. Don't invent completion status, test outcomes, timestamps, API credentials, performance figures, or deployment URLs.
6. No secret values in prompts, commits, logs or documentation. Keep `.env.example` placeholders only.
7. Record changes and AI usage honestly in README; update ARCHITECTURE.md when design changes.
8. Keep accessible fallback controls for mobile and keyboard users.
9. Do not add optional features before mandatory tests pass.
10. Explain major decisions in plain language suitable for a technical walkthrough.

## Shared status format (append/update after each milestone)
```
Date/time (IST):
Milestone:
Owner/tool:
Branch/commit:
Files changed:
Requirements addressed (M1..M7):
Commands/tests run and actual results:
What works / what is not yet verified:
Known bugs / blockers:
Decisions and trade-offs:
AI assistance used:
Next recommended task:
```

## Initial milestone ownership / gates
1. Foundation (Antigravity): repo, README, env example, health, DB schema, auth. Gate: endpoint tests and role denial.
2. Simulator/scoring (Antigravity): perpetual demo, legal-ball scoring, persistence. Gate: deterministic unit tests and restart/loop checks.
3. WebSocket (Antigravity, Claude review): fan-out, since replay, race-free ordering. Gate: 50 clients <=1s and reconnect with no gaps/duplicates.
4. Predictions (Antigravity, Claude review): locking, unique fan/over, scoring and leaderboard. Gate: concurrent duplicate submissions and boundary tests.
5. Chat/AI (Antigravity, Claude review): moderation, rate limit, async commentary, grounded Q&A. Gate: 422, 5/10s, refusal and AI outage tests.
6. Stadium UI (Antigravity, participant visual approval): spectator perspective, realistic player positions, clickable hotspots, score and accessible fallback. Gate: mobile and keyboard QA.
7. Deployment/docs (Antigravity, participant verification): live backend/WebSocket/simulator, incognito test, README, ARCHITECTURE, AI log, submission checklist. Gate: independent live smoke test.

## Ready-to-paste prompt for Antigravity
Read `PROJECT_SPEC.md` and `AI_HANDOFF.md` in full. You are the primary implementer for Krikbuzz Live. Do not implement the whole project at once. First inspect the workspace and propose a concise file structure, dependency list, deployment strategy for a continuously running WebSocket + simulator service, and milestone 1 acceptance tests. Clearly distinguish competition mandates from our design choices. Wait for approval before making broad changes. Once approved, implement only milestone 1, run its tests, and report actual results in the shared status format. Preserve the interactive spectator-stadium vision for the UI milestone. Do not expose secrets or fabricate test results.

## Ready-to-paste prompt for Claude
You are an independent reviewer, not the primary implementer, for Krikbuzz Live. Read the supplied excerpts from `PROJECT_SPEC.md`, `AI_HANDOFF.md`, and the code/test output I provide. Review for correctness against AccioJob's required API contract, security, ball scoring, WebSocket replay race conditions, prediction locking, AI grounding and test coverage. Return prioritized findings with evidence and actionable fixes. Do not assume unprovided files or claim tests ran. Do not rewrite the entire project or alter the product owner's stadium design.

## Review and change-control loop
1. Participant sends a scoped task to Antigravity.
2. Antigravity implements and reports files/tests/status.
3. Participant sends relevant diff/tests to Claude for independent review.
4. Copilot helps interpret findings and prioritize.
5. Antigravity fixes confirmed issues; participant verifies.
6. Update status and AI usage log, then move to next milestone.

## Current state at creation
- Active workspace: `C:\Krickbuzz - Live`.
- Runtime verified: Node.js `v26.15.1`, npm `11.21.3` (use `npm.cmd` if PowerShell blocks `npm.ps1`).
- Database decision: Neon PostgreSQL (Singapore region, free plan); no local PostgreSQL or Docker required. Keep all credentials in environment variables, never in Git.
- Preferred hosting: Railway (subject to free-tier suitability verification for 24/7 WebSocket + simulator operation through Jan 31).
- Clarified contract rules: simulator gap must never exceed 3 seconds between deliveries (including when looping); predictions lock on the first delivery of an over even if it is a wide or no-ball.
- Antigravity installed on Windows and signed in; no paid plan.
- Claude regular chat available; Claude Code not installed; Cursor not installed.
- Design mockup chosen as visual reference, but image has inaccurate cricket positioning; final scene must use intentional positions.
- No repository, implementation, tests or deployment has been verified yet. Milestone 1 awaiting participant approval.
