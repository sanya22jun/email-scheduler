# Phase-wise prompts for Claude Code

How to use:
- Keep `plan-scheduler.md` in the repo root. Every prompt below points Claude Code back to it.
- Start a fresh Claude Code session (or `/clear`) for each phase, then paste that phase's prompt as it is.
- Lines marked **You first** are things you do before pasting the prompt. They need your accounts or keys.
- Read the summary Claude Code gives at the end of each phase before moving on. You'll be asked about this code in the interview.

---

## Phase 0 — Orientation (no code)

```
Read plan-scheduler.md completely. It is the source of truth for this project.
Do not write any code yet.

Reply with:
1. A 10-line summary of the architecture in your own words.
2. Anything in the plan that is ambiguous, contradictory, or that you think will not work with current versions of the listed libraries (BullMQ 5, Prisma 6, Next.js 15, Tailwind 4, @elastic/elasticsearch 8, @bull-board/express). Be specific.
3. The exact commands you expect to run in Phase 1.

Rules for this whole project (from section 0 of the plan): follow phases in order, no cron of any kind, no copying public solutions to this assignment, verify library APIs against installed versions, commit at the end of every phase.
```

---

## Phase 1 — Scaffold & infra

**You first:** install Node 20+, pnpm, Docker Desktop. Run `git init` if you haven't.

```
Implement Phase 1 of plan-scheduler.md (sections 2, 3 and 14 → Phase 1).

Create:
- pnpm workspace: root package.json, pnpm-workspace.yaml, tsconfig.base.json, .gitignore, .editorconfig, eslint + prettier configs.
- apps/server, apps/web (placeholder only — the real Next.js app comes in Phase 12), packages/shared, each with its own package.json and tsconfig extending the base. Package names: @app/server, @app/web, @app/shared.
- docker-compose.yml exactly as section 3 describes: postgres:16-alpine, redis:7-alpine with AOF + noeviction, elasticsearch 8.15.x single-node with security off, named volumes and healthchecks for all three.
- .env.example at the root listing every variable from section 3 with comments, plus apps/server/.env.example and apps/web/.env.example.
- Root scripts: dev, typecheck, test, lint, db:migrate, reindex, load:test (later ones can be stubs that echo "not implemented yet").
- docs/ folder with an empty architecture.md and a docs/figma/.gitkeep.

Verify:
- docker compose up -d → all three services report healthy (show me `docker compose ps`).
- pnpm install && pnpm -r typecheck passes.

Then commit: "chore: scaffold monorepo and local infra". Stop and summarize what you created.
```

---

## Phase 2 — Server foundation

```
Implement Phase 2 of plan-scheduler.md (sections 3, 4, 12 and Phase 2).

In apps/server:
- src/config/env.ts: zod schema for every server env var in section 3, with defaults where the plan gives one. Export a single frozen `env`. On failure, print each missing/invalid var on its own line and exit(1).
- src/lib/logger.ts (pino, pretty in dev), src/lib/prisma.ts, src/lib/redis.ts (factory: one for queues, one for workers with maxRetriesPerRequest: null), src/lib/errors.ts (AppError with code + status), src/lib/time.ts.
- prisma/schema.prisma exactly as section 4. Run the first migration.
- src/http/app.ts: express app factory with json body limit 1mb, cookie-parser, request logging, routes mounted under /api, errorHandler last.
- middleware/validate.ts (zod body/query/params) and middleware/errorHandler.ts producing { error: { code, message, details? } }; zod errors → 400.
- routes/health.ts: GET /healthz checking Postgres, Redis and Elasticsearch, returning per-dependency status.
- src/server.ts and src/worker.ts entrypoints. Both handle SIGINT/SIGTERM gracefully (worker.ts has nothing to run yet, just boot, log and shut down cleanly).
- Wire root `pnpm dev` to run server and worker with tsx watch.

Verify: curl localhost:4000/healthz shows all ok; removing SESSION_SECRET from .env crashes with a readable message.
Commit: "feat(server): config, logging, prisma schema, express foundation". Stop and summarize.
```

---

## Phase 3 — Google auth

**You first:** Google Cloud Console → OAuth consent screen (External, Testing, add your Gmail as a test user) → Credentials → Web client. Authorized redirect URI: `http://localhost:3000/api/auth/google/callback`. Put the client ID and secret in `apps/server/.env`. Generate `SESSION_SECRET` with `openssl rand -base64 48`.

```
Implement Phase 3 of plan-scheduler.md (section 10).

- modules/auth/session.ts: sign/verify the `sid` cookie as an HS256 JWT with jose ({ sub: userId }, 7 days). Cookie: httpOnly, sameSite=lax, secure only in production, path=/.
- modules/auth/google.ts: OAuth2Client from google-auth-library. Random state stored in a short-lived signed httpOnly cookie `oauth_state` (10 min), verified on callback. Use verifyIdToken, upsert User by googleSub.
- routes/auth.ts: GET /api/auth/google, GET /api/auth/google/callback (redirect to ${WEB_APP_URL}/scheduled on success, /login?error=oauth on failure), GET /api/auth/me, POST /api/auth/logout.
- middleware/requireAuth.ts attaching req.user (augment the Express Request type properly).
- No Passport.

The web app doesn't exist yet, so for testing temporarily point GOOGLE_REDIRECT_URI at http://localhost:4000/api/auth/google/callback (and add that URI in Google Console too). Note in your summary that it switches back to :3000 in Phase 12.

Add unit tests for session sign/verify (expired and tampered tokens rejected).
Verify: visiting localhost:4000/api/auth/google logs me in and /api/auth/me returns my profile; logout clears it.
Commit: "feat(auth): google oauth with jwt session cookie". Stop and summarize.
```

---

## Phase 4 — Senders (Ethereal)

**You first:** generate `APP_ENCRYPTION_KEY` with `openssl rand -base64 32`.

```
Implement Phase 4 of plan-scheduler.md (section 11).

- lib/crypto.ts: AES-256-GCM encrypt/decrypt using APP_ENCRYPTION_KEY, format iv:tag:ciphertext (base64). Unit tests: round-trip, tampered ciphertext throws, wrong key throws.
- modules/senders/provision.ts: if the user has no senders, create SENDERS_PER_USER Ethereal accounts with nodemailer.createTestAccount() inside a transaction guarded by pg_advisory_xact_lock keyed on the user id, so parallel requests can't double-provision. Labels "Sender 1", "Sender 2", …
- modules/senders/transport.ts: cached nodemailer transport per sender id (pool: true, maxConnections: 2). When SMTP_DRY_RUN=true use jsonTransport instead.
- routes/senders.ts: GET /api/senders (requireAuth) returns { id, label, fromEmail } only, never credentials.
- Shared DTO types for senders in packages/shared.

Verify: first GET creates 2 senders, second GET returns the same 2, and 5 parallel GETs for a fresh user still end with exactly 2 (write this as a test).
Commit: "feat(senders): ethereal sender provisioning with encrypted credentials". Stop and summarize.
```

---

## Phase 5 — Campaign scheduling API

```
Implement Phase 5 of plan-scheduler.md (sections 5, 6.1 and 12).

- packages/shared: zod schemas + inferred types for CreateCampaignRequest/Response, EmailListItem, EmailDetail, EmailStats, the list query params, and the error shape. Server and web will both import these.
- queues/names.ts, queues/connection.ts, queues/producers.ts: the three queues from section 5 with the exact job options listed there. Job ids: email.id for sends; idx-email-<id> / idx-campaign-<id> for indexing. No ':' in ids.
- modules/campaigns/planner.ts: a pure function computing plannedAt for each recipient. Unit test it (start in the past → now; delay 0; large lists).
- modules/campaigns/createCampaign.ts following section 6.1 step by step: normalize + dedupe recipients, clamp hourlyLimit with a warning, verify sender ownership, sanitize-html the body, one transaction with createMany in chunks of 1000, unique (userId, idempotencyKey) returning the existing campaign with 200 on replay, then addBulk in chunks of 500 after commit, then one search-index CAMPAIGN job.
- routes/campaigns.ts: POST /api/campaigns (Idempotency-Key header required).
- routes/emails.ts: GET /api/emails (tab, status, keyset cursor, limit), GET /api/emails/stats, GET /api/emails/:id. All scoped to req.user.

There is no worker yet, so jobs will just sit delayed in Redis. That's expected.

Verify:
- POST with 3 recipients → 3 rows and 3 delayed jobs (show me the Redis keys or getDelayed()).
- Same Idempotency-Key twice → one campaign.
- A 1000-recipient POST responds in under 1 second (time it).
Commit: "feat(campaigns): schedule api with delayed jobs and idempotency key". Stop and summarize.
```

---

## Phase 6 — Worker & delivery state machine

```
Implement Phase 6 of plan-scheduler.md (section 6.2 without the throttle block, plus 6.3).

- modules/delivery/stateMachine.ts: claim (conditional UPDATE … WHERE status='SCHEDULED' RETURNING), markSent, releaseForRetry, markFailed. Each is one SQL statement. Use Prisma $executeRaw / updateMany with a where on status, whichever makes the conditional update provably atomic.
- modules/delivery/sendEmail.processor.ts: the pipeline from section 6.2 minus the throttle block. Leave a clearly marked `// THROTTLE (Phase 7)` spot. Includes: noop on SENT/FAILED, SENDING-on-entry → FAILED 'delivery_state_unknown', deterministic messageId, previewUrl via nodemailer.getTestMessageUrl, retry vs final-attempt handling, search-index enqueue in finally (the index worker comes in Phase 10, so just enqueue).
- worker.ts: start the email-send worker with concurrency = WORKER_CONCURRENCY. Graceful shutdown waits for active jobs.

Tests:
- Two concurrent claim() calls on the same email → exactly one wins.
- Processor called twice for the same email → one send (mock the transport).
- SMTP error on attempt 1 of 3 → row back to SCHEDULED; on the last attempt → FAILED.

Verify manually: schedule 3 emails 1 minute out, watch them arrive in Ethereal (log the preview URLs).
Commit: "feat(worker): idempotent send pipeline with configurable concurrency". Stop and summarize.
```

---

## Phase 7 — Throttling (rate limit + delay)

```
Implement Phase 7 of plan-scheduler.md (section 7 in full). This is the most important backend phase, so take your time.

- modules/throttle/reserveSlot.lua: implement the algorithm in section 7 exactly. Use redis.call('TIME') for the clock, the key names listed there, PEXPIREAT on counters, the bounded loop, and the SET NX notify flag. Keep the script readable with comments.
- modules/throttle/reserveSlot.ts: load it with defineCommand, typed wrapper returning { slotAt, deferred, hitSender, notify, window }.
- Wire into sendEmail.processor.ts at the THROTTLE spot, as in section 6.2: reuse job.data.slotAt if it's already due; otherwise reserve; if the slot is in the future, call updateData, update scheduledAt/deferCount when deferred, enqueue index, moveToDelayed(slotAt, token), then throw DelayedError. Check the installed BullMQ's exact API for moveToDelayed and DelayedError before writing this.
- Enqueue slack-notify SENDER_LIMIT when notify is true (the notifier comes in Phase 11).

Integration tests against real Redis (use a dedicated DB index and flush between tests):
1. 1000 concurrent reservations for one sender → all slot timestamps distinct and at least MIN_SEND_GAP_MS apart.
2. Cap 5 per window, 12 reservations → windows hold 5/5/2, in reservation order.
3. Campaign cap lower than sender cap is respected.
4. Two separate ioredis clients ("two instances") share the same limits.
5. The notify flag is true exactly once per sender per window.
6. Global cap (when > 0) applies across senders.

Manual check: RATE_WINDOW_MS=120000, MAX_EMAILS_PER_HOUR_PER_SENDER=5, 12 recipients → 5 sent, 7 deferred into later windows, 0 failed. Show me the DB rows.
Commit: "feat(throttle): atomic redis slot reservation for gap and hourly limits". Stop and summarize, including a short paragraph I can reuse in the README explaining how it works.
```

---

## Phase 8 — Persistence & reconciliation

```
Implement Phase 8 of plan-scheduler.md (section 6.4).

- modules/recovery/reconcile.ts: Redis lock (SET NX PX 60000), page through SCHEDULED emails in batches of 1000 and re-add missing jobs with the same jobId and the remaining delay, mark orphaned SENDING rows FAILED 'delivery_state_unknown', log counts. Runs once in worker.ts after workers start. It must not loop or poll.
- Tests: delete a delayed job from Redis → reconcile re-adds it; a SENDING row with no job → FAILED; running reconcile twice changes nothing the second time.

Manual restart test, and write these exact steps into docs/architecture.md:
1. Schedule 5 emails 2 minutes out.
2. Stop server + worker.
3. docker compose restart redis.
4. Start everything again.
5. Confirm the delayed jobs still exist and all 5 send once at the right time.

Commit: "feat(recovery): boot-time reconciliation of scheduled jobs". Stop and summarize.
```

---

## Phase 9 — Bull Board

```
Implement Phase 9 of plan-scheduler.md.

- queues/board.ts: @bull-board/express + BullMQAdapter for email-send, slack-notify and search-index, mounted at /admin/queues in server.ts, protected by middleware/basicAuth.ts (BULL_BOARD_USER / BULL_BOARD_PASS, constant-time compare).
- Check the installed @bull-board version's API (ExpressAdapter + setBasePath) before writing code.

Verify: localhost:4000/admin/queues asks for credentials and then shows delayed jobs from a test campaign.
Commit: "feat(ops): bull board dashboard behind basic auth". Stop.
```

---

## Phase 10 — Elasticsearch

```
Implement Phase 10 of plan-scheduler.md (section 8).

- modules/search/esClient.ts and mapping.ts: create ES_INDEX on worker boot if it's missing, with the mapping in section 8.
- modules/search/indexer.processor.ts: EMAIL → read row from DB and upsert; CAMPAIGN → bulk in chunks of 500. Strip HTML to bodyText (first 5KB). Missing row → delete the doc.
- Start the search-index worker in worker.ts.
- modules/search/searchEmails.ts + routes/search.ts: GET /api/emails/search?q=&tab=&cursor= with the bool query from section 8 (userId + status filters, multi_match with fuzziness AUTO), returning the same EmailListItem DTO as the list endpoint. If ES is unreachable, return 503 with code SEARCH_UNAVAILABLE.
- scripts/reindex.ts wired to `pnpm reindex`.

Verify: create a campaign, then search by recipient, by a subject word and by a body word. After sending, the status in search results updates. Stop ES → search returns 503 and the lists still work.
Commit: "feat(search): elasticsearch indexing via queue and search api". Stop and summarize.
```

---

## Phase 11 — Slack integration

**You first:**
1. Start a tunnel: `cloudflared tunnel --url http://localhost:3000` (or `ngrok http 3000`) and copy the https URL.
2. At api.slack.com/apps, create an app from scratch in your workspace.
3. Under OAuth & Permissions, add the scope `incoming-webhook` and the redirect URL `https://<tunnel>/api/integrations/slack/callback`.
4. Put `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and `SLACK_REDIRECT_URI` in `apps/server/.env`.

Until Phase 12 the tunnel can point at :4000 instead. Restart it on :3000 later and update the redirect URL in Slack if the tunnel URL changes.

```
Implement Phase 11 of plan-scheduler.md (section 9).

- modules/slack/oauth.ts: build the authorize URL with a signed state JWT ({ userId, nonce }, 10 min, SESSION_SECRET); on callback verify the state, exchange the code at oauth.v2.access, and upsert SlackIntegration with the webhook URL and token encrypted via lib/crypto.ts and active=true.
- routes/slack.ts: GET status, GET connect (requireAuth), GET callback (no session — the user comes from the state), DELETE (best-effort auth.revoke, then delete the row), POST test.
- modules/slack/messages.ts: Block Kit message for SENDER_LIMIT (sender address, N/N, window start–end in UTC, campaign subject, resume time) and for TEST.
- modules/slack/notifier.processor.ts: load the integration at processing time with no caching; if missing or inactive, complete silently; on 403/404/410 set active=false and complete; on 429/5xx throw so it retries. Start this worker in worker.ts.

Tests (mock fetch): no integration → completes without throwing; 404 → integration marked inactive; 500 → throws.

Verify end to end with real Slack:
1. Connect → test message arrives.
2. With the Phase 7 demo env (window 120000, cap 5), send 12 emails → exactly one limit message.
3. Disconnect → repeat → no message, no errors in the logs.
4. Reconnect without restarting anything → the next limit hit posts again.

Commit: "feat(slack): oauth connect and rate-limit notifications". Stop and summarize.
```

---

## Phase 12 — Web scaffold & UI kit

**You first:** export the seven Figma frames as PNGs into `docs/figma/`: `01-login.png`, `02-scheduled.png`, `03-sent.png`, `04-detail.png`, `05-compose-send-later.png`, `06-compose.png`, `07-compose-recipients.png`. If you can sign in to Figma, note the exact hex colors from Inspect. Switch `GOOGLE_REDIRECT_URI` back to the `:3000` callback in `.env` and in Google Console.

```
Implement Phase 12 of plan-scheduler.md (section 13.1 tokens, 13.2 behaviour, Phase 12).

First look at every image in docs/figma/ and list what UI primitives you see.

Then in apps/web:
- Create a Next.js 15 App Router app with TypeScript, Tailwind 4, the src/ dir and the folder layout from section 2.
- next.config.ts: rewrites /api/:path* → ${API_INTERNAL_URL}/api/:path*.
- globals.css: design tokens from section 13.1 via @theme. Use exact Figma values if I've added them to docs/figma/, otherwise the plan's values. Inter via next/font, plus a pixel display font for the logo.
- components/ui: Button (variants: solid, outline-pill, ghost, link; sizes; loading), IconButton, Input, NumberInput, Select, Pill (scheduled/sent/failed/throttled/neutral), Avatar (image with initial fallback), Spinner, Skeleton, EmptyState, Popover, Toast provider (sonner is fine), Tooltip. Fully typed props, forwardRef where it makes sense, no duplicated styles.
- providers.tsx: TanStack Query provider + Toaster.
- lib/api.ts: typed fetch wrapper using types from @app/shared; parses the error shape into ApiError; redirects to /login on 401. lib/format.ts: date helpers ("Tue 9:15:12 AM", "Nov 3, 10:23 AM"). lib/cn.ts.
- A temporary /dev/ui page rendering every component, for me to check against Figma. Delete it in Phase 16.

Verify: pnpm dev starts web on :3000 and /api/healthz works through the rewrite.
Commit: "feat(web): next app scaffold, design tokens and ui kit". Stop and summarize.
```

---

## Phase 13 — Login page

```
Implement Phase 13 of plan-scheduler.md (Frame 1 in section 13.1). Match docs/figma/01-login.png closely.

- app/login/page.tsx: centered card, "Login" title, "Login with Google" button that navigates to /api/auth/google, the "or sign up through email" divider, Email ID and Password inputs, and a green Login button. Email/password submit shows the toast described in the plan.
- Show an error toast when ?error=oauth is present.
- middleware.ts: no sid cookie on app routes → /login; sid cookie on /login → /scheduled.

Verify: full Google login round trip through :3000 lands on /scheduled (that page can be blank for now).
Commit: "feat(web): login page with google oauth". Stop.
```

---

## Phase 14 — App shell & email lists

```
Implement Phase 14 of plan-scheduler.md (Frames 2 & 3, section 13.2 Lists/Search/Filter). Match docs/figma/02-scheduled.png and 03-sent.png.

- app/(app)/layout.tsx: sidebar shell; fetch /api/auth/me for the user card.
- components/layout: Logo, Sidebar, NavItem (icon, label, count, active state), UserMenu (avatar, name, email, chevron → dropdown with the Slack section placeholder and Logout).
- features/emails: useEmailList (useInfiniteQuery), useEmailStats, useEmailSearch (300ms debounce), ListToolbar (search, filter menu, refresh), EmailRow, EmailList with skeleton loading, empty state with a Compose CTA, error state with retry, and "Load more".
- Scheduled page: refetch every 15s while the window is focused. Throttled rows show the throttled pill with the new time.
- Sent page: Sent/Failed pills; filter All/Sent/Failed.
- Row click → /emails/[id] (placeholder until Phase 16).
- Sidebar counts from /api/emails/stats.

Verify with real data: schedule a campaign via curl, see it in Scheduled; once sent, see it in Sent; search works; empty states show for a fresh user.
Commit: "feat(web): dashboard shell with scheduled and sent lists". Stop and summarize.
```

---

## Phase 15 — Compose

```
Implement Phase 15 of plan-scheduler.md (Frames 5–7, section 13.2 Compose). Match docs/figma/05, 06 and 07.

- features/compose/leadParser.ts (pure): .csv via papaparse and .txt via split, collecting every email-like cell from any column, deduped case-insensitively. Returns { valid, invalidCount }. Unit tests with messy CSVs (headers, extra columns, duplicates, blank lines, mixed case).
- RecipientField: chips (first 3 + "+N"), Enter/comma/paste adds addresses, backspace removes the last one, "Upload List" button, and helper text "N email addresses detected" (+ "M invalid skipped").
- SendLaterPopover: date-time input + the four presets from the plan, Cancel / Done.
- RichTextEditor: Tiptap with the toolbar from the plan.
- ComposeForm: From select (GET /api/senders), Subject, Delay between 2 emails (seconds), Hourly Limit, body. Header with back arrow, disabled paperclip with tooltip, clock → popover, action pill "Send" or "Send Later". Client validation with the shared zod schema, field-level errors, Idempotency-Key generated once per mount, submit disabled while pending, success toast with the first send time, navigate to /scheduled. Show server warnings (e.g. hourly limit clamped) as a toast.

Verify: upload a CSV of 15 leads → count shown → Send Later in 2 minutes → rows appear in Scheduled → they send.
Commit: "feat(web): compose with lead upload, send later and rich text". Stop and summarize.
```

---

## Phase 16 — Email detail + Slack UI

```
Implement Phase 16 of plan-scheduler.md (Frame 4, plus the Slack card from 13.2). Match docs/figma/04-detail.png.

- app/(app)/emails/[id]/page.tsx + features/email-detail/EmailDetail: header (back, subject, short id, disabled star/archive/trash with tooltip, avatar), sender block, recipient, date, status pill, "Open in Ethereal" link when previewUrl exists, body sanitized with DOMPurify. Loading, not-found and error states.
- features/slack: useSlackStatus + SlackConnectCard inside UserMenu: "Connect Slack" (full navigation to /api/integrations/slack/connect) or "Connected to #channel" with "Send test" and "Disconnect". Toast on ?slack=connected / ?slack=error, then strip the query param.
- Delete the /dev/ui page from Phase 12.

Verify: open a sent email, then its Ethereal link; connect and disconnect Slack from the UI.
Commit: "feat(web): email detail and slack connect ui". Stop.
```

---

## Phase 17 — Tests & load script

```
Implement Phase 17 of plan-scheduler.md.

- Fill test gaps listed under Phase 17 in the plan. Run the whole suite and fix anything flaky.
- scripts/loadTest.ts (pnpm load:test -- --count 1000 --cap 200 --gap 2000): with SMTP_DRY_RUN=true, create one campaign through the service layer (not HTTP), run reservations the way the worker does, then print a table of emails per window, min/max gap between consecutive slots, total windows used, and assert no duplicate slots or recipients. Also time the campaign insert.
- Add a GitHub Actions workflow: install, typecheck, lint, test (with postgres + redis services).

Show me the load test output for 1000 and 5000 emails.
Commit: "test: integration coverage and load test script". Stop and summarize.
```

---

## Phase 18 — README & architecture docs

```
Implement Phase 18 of plan-scheduler.md (section 15).

- README.md following section 15's outline. Plain, direct language; no marketing tone. Include the real values we chose (2s min gap per sender, 200/h per sender, WORKER_CONCURRENCY=5) and the load test numbers from Phase 17.
- docs/architecture.md: mermaid diagrams for (1) system components, (2) the schedule → send sequence including throttle deferral, (3) restart/reconciliation, (4) Slack OAuth with the signed state. Keep the restart steps from Phase 8.
- Feature checklist table mapping every assignment requirement to the file(s) that implement it.
- Assumptions & trade-offs section from the plan, plus anything we actually changed during the build. Check git log and tell me what changed before writing it.

Don't invent features we didn't build. Stop and give me the README to review before committing.
```

After you've reviewed and edited the README so it sounds like you:

```
Commit the README and docs: "docs: readme and architecture".
```

---

## Phase 19 — Demo rehearsal

```
Help me rehearse the demo in section 16 of plan-scheduler.md.

1. docker compose down -v, then bring everything up from scratch following only the README. Report any step that fails or is unclear and fix the README.
2. Prepare demo fixtures: docs/demo/leads-15.csv, and a docs/demo/demo.env.example with RATE_WINDOW_MS=120000 and MAX_EMAILS_PER_HOUR_PER_SENDER=5.
3. Give me a timed shot list (≤ 5 minutes) with the exact clicks/commands for each step, including the restart and rate-limit moments and the SQL query proving no duplicates.

Commit: "chore: demo fixtures and readme fixes". Stop.
```

---

## If something goes wrong mid-phase

```
Stop. Re-read the relevant section of plan-scheduler.md. Explain what's failing, what you've tried, and the two most likely causes. Don't change the architecture without asking me.
```
