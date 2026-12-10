# plan.md — Email Job Scheduler (ReachInbox assignment)

> **Source of truth for Claude Code.** Work through the phases in order. Each phase ends with a "Done when" checklist — do not start the next phase until every box is satisfied, typecheck passes, and the phase is committed.

---

## 0. Rules for Claude Code (read first)

1. **Follow phases in order.** One phase = one or more focused commits with real messages (e.g. `feat(worker): idempotent send state machine`). Never squash the whole project into one commit — reviewers read the history.
2. **Originality.** Do not search for, open, or adapt existing public solutions to this assignment (GitHub repos, gists, blog posts titled "ReachInbox assignment", etc.). Build from this plan and official library docs only. Use the naming, module layout and algorithms defined here.
3. **No cron, anywhere.** Forbidden: `node-cron`, `cron`, `agenda`, `bree`, `node-schedule`, OS crontab, BullMQ *repeatable* jobs / job schedulers, and `setInterval`/`setTimeout` loops used to poll for due emails. Scheduling = BullMQ delayed jobs only. (Boot-time reconciliation runs once per process start — that's allowed.)
4. **Verify library APIs against the installed version** (`node_modules/<pkg>/package.json` + its README/types) before using them. Versions below are minimums, not pins.
5. **No hardcoded limits.** Every limit, delay, concurrency value and URL comes from validated env config.
6. **Ask before deviating** from an architectural decision in this file. Small implementation details are your call.
7. After each phase: `pnpm -r typecheck && pnpm -r test` must pass.

---

## 1. What we're building

A full-stack email scheduler:

- **Server** (Express + TypeScript): REST API, Google OAuth, Slack OAuth, Bull Board.
- **Worker** (same package, separate entrypoint): BullMQ workers for sending, Slack notifications, search indexing.
- **Web** (Next.js App Router + Tailwind + TypeScript): login, dashboard (Scheduled / Sent), compose, email detail, Slack connect.
- **Infra** (docker-compose): PostgreSQL 16, Redis 7 (AOF on), Elasticsearch 8 (single node).
- **SMTP**: Ethereal (fake SMTP), multiple senders per user.

### Distinctive design decisions (keep these — they're what makes this implementation ours)

| Area | Decision |
|---|---|
| Rate limiting + delay | A single **atomic Redis Lua "slot reservation" script**. Each job reserves an exact send timestamp that satisfies: per-sender min gap, per-campaign gap, per-sender hourly cap (env), per-campaign hourly cap (UI), optional global cap. Over-limit jobs are moved to their reserved slot in a future window — never dropped, never a thundering herd. |
| Idempotency | Postgres row is the source of truth with a **conditional state machine** (`SCHEDULED → SENDING → SENT/FAILED`), BullMQ `jobId = email.id`, and an `Idempotency-Key` on campaign creation. At-most-once delivery for the crash-mid-SMTP edge case (documented trade-off). |
| Persistence | Redis AOF + `noeviction`, plus **boot-time reconciliation** that re-creates any missing delayed job from Postgres. |
| Slack | OAuth v2 with `incoming-webhook` scope; user identified on callback by a **signed `state` JWT** (works through an HTTPS tunnel where the session cookie isn't present). Notifications go through their own queue so Slack outages never block sending. |
| Search | Postgres → `search-index` queue → Elasticsearch. Index jobs re-read the row from DB (last-write-wins, idempotent). `pnpm reindex` rebuilds from DB. |
| Auth | No Passport. `google-auth-library` + `jose` JWT session cookie. Browser talks only to Next.js; Next rewrites `/api/*` to Express (same-origin, no CORS). |

---

## 2. Repository layout

```
email-scheduler/
├─ docker-compose.yml
├─ .env.example                  # root: documents every var, both apps read their own .env
├─ package.json                  # pnpm workspaces + scripts
├─ pnpm-workspace.yaml
├─ tsconfig.base.json
├─ docs/
│  ├─ architecture.md            # diagrams (mermaid) + flows
│  └─ figma/                     # PNG exports of the 7 Figma frames (added by the human)
├─ packages/
│  └─ shared/                    # zod schemas + TS types for API contracts (used by server & web)
│     └─ src/{campaign.ts, email.ts, auth.ts, slack.ts, index.ts}
├─ apps/
│  ├─ server/
│  │  ├─ prisma/schema.prisma
│  │  ├─ src/
│  │  │  ├─ config/env.ts              # zod-validated env, single export `env`
│  │  │  ├─ lib/{logger.ts, prisma.ts, redis.ts, crypto.ts, errors.ts, time.ts}
│  │  │  ├─ http/
│  │  │  │  ├─ app.ts                  # express app factory
│  │  │  │  ├─ middleware/{requireAuth.ts, validate.ts, errorHandler.ts, basicAuth.ts}
│  │  │  │  └─ routes/{auth.ts, senders.ts, campaigns.ts, emails.ts, search.ts, slack.ts, health.ts}
│  │  │  ├─ modules/
│  │  │  │  ├─ auth/{google.ts, session.ts}
│  │  │  │  ├─ senders/{provision.ts, transport.ts}       # Ethereal accounts + nodemailer cache
│  │  │  │  ├─ campaigns/{planner.ts, createCampaign.ts}   # planner is a pure function
│  │  │  │  ├─ delivery/{sendEmail.processor.ts, stateMachine.ts}
│  │  │  │  ├─ throttle/{reserveSlot.lua, reserveSlot.ts}
│  │  │  │  ├─ search/{esClient.ts, mapping.ts, indexer.processor.ts, searchEmails.ts}
│  │  │  │  ├─ slack/{oauth.ts, notifier.processor.ts, messages.ts}
│  │  │  │  └─ recovery/reconcile.ts
│  │  │  ├─ queues/{names.ts, connection.ts, producers.ts, board.ts}
│  │  │  ├─ server.ts                  # entry: HTTP API + Bull Board
│  │  │  └─ worker.ts                  # entry: all BullMQ workers + reconcile on boot
│  │  ├─ scripts/{reindex.ts, loadTest.ts}
│  │  └─ test/...
│  └─ web/
│     ├─ next.config.ts                # rewrites /api/* → API_INTERNAL_URL
│     ├─ src/
│     │  ├─ middleware.ts              # redirect to /login when no session cookie
│     │  ├─ app/
│     │  │  ├─ layout.tsx, providers.tsx, globals.css
│     │  │  ├─ page.tsx                # → /scheduled
│     │  │  ├─ login/page.tsx
│     │  │  └─ (app)/
│     │  │     ├─ layout.tsx           # sidebar shell + auth check
│     │  │     ├─ scheduled/page.tsx
│     │  │     ├─ sent/page.tsx
│     │  │     ├─ compose/page.tsx
│     │  │     └─ emails/[id]/page.tsx
│     │  ├─ components/
│     │  │  ├─ ui/{Button, IconButton, Input, Select, Pill, Avatar, Spinner, Skeleton, EmptyState, Popover, Toast}.tsx
│     │  │  └─ layout/{Sidebar, UserMenu, Logo, NavItem}.tsx
│     │  ├─ features/
│     │  │  ├─ emails/{EmailList, EmailRow, ListToolbar, useEmailList, useEmailStats, useEmailSearch}.tsx
│     │  │  ├─ compose/{ComposeForm, RecipientField, UploadListButton, SendLaterPopover, RichTextEditor, leadParser}.tsx
│     │  │  ├─ email-detail/{EmailDetail}.tsx
│     │  │  └─ slack/{SlackConnectCard, useSlackStatus}.tsx
│     │  └─ lib/{api.ts, format.ts, cn.ts}
│     └─ ...
```

Package manager: **pnpm**. Root scripts: `dev` (runs server, worker, web concurrently), `typecheck`, `test`, `db:migrate`, `reindex`, `load:test`.

Tech (minimum versions): Node 20+, TypeScript 5, Express 4/5, BullMQ 5, ioredis 5, Prisma 6, @elastic/elasticsearch 8, nodemailer 6, jose 5, zod 3, pino 9, @bull-board/express 6, google-auth-library 9, sanitize-html; Next.js 15, React 19, Tailwind 4, @tanstack/react-query 5, papaparse, @tiptap/react, dompurify, sonner (toasts) or a small custom toast.

---

## 3. Infrastructure

### docker-compose.yml
- `postgres:16-alpine` — volume `pgdata`, healthcheck `pg_isready`.
- `redis:7-alpine` — command: `redis-server --appendonly yes --appendfsync everysec --maxmemory-policy noeviction`, volume `redisdata`. (`noeviction` is required by BullMQ; AOF makes delayed jobs survive Redis restarts.)
- `docker.elastic.co/elasticsearch/elasticsearch:8.15.x` — `discovery.type=single-node`, `xpack.security.enabled=false`, `ES_JAVA_OPTS=-Xms512m -Xmx512m`, volume `esdata`, healthcheck on `/_cluster/health`.

App processes run on the host via `pnpm dev` (simpler debugging). Optional later: Dockerfiles.

### Environment variables

**apps/server/.env**
| Var | Default | Purpose |
|---|---|---|
| `PORT` | 4000 | API port |
| `WEB_APP_URL` | http://localhost:3000 | Redirect target after OAuth |
| `DATABASE_URL` | postgres://app:app@localhost:5432/scheduler | |
| `REDIS_URL` | redis://localhost:6379 | |
| `ELASTICSEARCH_URL` | http://localhost:9200 | |
| `ES_INDEX` | emails_v1 | |
| `SESSION_SECRET` | — (≥32 chars) | Signs session + OAuth state JWTs |
| `APP_ENCRYPTION_KEY` | — (32-byte base64) | AES-256-GCM for SMTP passwords + Slack webhook URLs |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | |
| `GOOGLE_REDIRECT_URI` | http://localhost:3000/api/auth/google/callback | goes through Next rewrite |
| `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET` | — | |
| `SLACK_REDIRECT_URI` | https://<tunnel>/api/integrations/slack/callback | Slack requires HTTPS |
| `WORKER_CONCURRENCY` | 5 | send-queue concurrency |
| `MIN_SEND_GAP_MS` | 2000 | min gap between two sends from the same sender |
| `MAX_EMAILS_PER_HOUR_PER_SENDER` | 200 | per-sender cap per window |
| `MAX_EMAILS_PER_HOUR_GLOBAL` | 0 | 0 = disabled; otherwise global cap per window |
| `RATE_WINDOW_MS` | 3600000 | window length. Set to e.g. 120000 **only for the demo video** |
| `SEND_MAX_ATTEMPTS` | 3 | BullMQ attempts for transient SMTP errors |
| `SENDERS_PER_USER` | 2 | Ethereal senders auto-provisioned per user |
| `SMTP_DRY_RUN` | false | true → nodemailer `jsonTransport` (for load tests) |
| `BULL_BOARD_USER` / `BULL_BOARD_PASS` | — | basic auth for `/admin/queues` |
| `LOG_LEVEL` | info | |

**apps/web/.env.local**: `API_INTERNAL_URL=http://localhost:4000`.

Validate all of the above in `config/env.ts` with zod; crash on boot with a readable message if anything is missing.

---

## 4. Data model (Prisma)

```prisma
enum EmailStatus { SCHEDULED SENDING SENT FAILED }

model User {
  id         String   @id @default(uuid())
  googleSub  String   @unique
  email      String
  name       String
  avatarUrl  String?
  createdAt  DateTime @default(now())
  senders    Sender[]
  campaigns  Campaign[]
  slack      SlackIntegration?
}

model Sender {                    // one Ethereal account, owned by a user (tenant)
  id            String   @id @default(uuid())
  userId        String
  label         String            // e.g. "Sender 1"
  fromEmail     String
  smtpHost      String
  smtpPort      Int
  smtpUser      String
  smtpPassEnc   String            // AES-256-GCM
  createdAt     DateTime @default(now())
  user          User     @relation(fields: [userId], references: [id])
  @@index([userId])
}

model Campaign {
  id              String   @id @default(uuid())
  userId          String
  senderId        String
  subject         String
  bodyHtml        String            // sanitized server-side
  startAt         DateTime
  delayMs         Int               // user's "delay between 2 emails"
  hourlyLimit     Int               // user's "hourly limit" (clamped to env cap)
  recipientCount  Int
  idempotencyKey  String
  createdAt       DateTime @default(now())
  @@unique([userId, idempotencyKey])
}

model Email {
  id            String      @id @default(uuid())   // also the BullMQ jobId
  campaignId    String
  userId        String                            // denormalized for list queries
  senderId      String
  toAddress     String
  seq           Int                               // position in campaign (ordering)
  status        EmailStatus @default(SCHEDULED)
  plannedAt     DateTime                          // original planned time
  scheduledAt   DateTime                          // current effective time (moves on deferral)
  deferCount    Int         @default(0)
  claimToken    String?                           // set when SENDING
  sentAt        DateTime?
  failedAt      DateTime?
  error         String?
  messageId     String?
  previewUrl    String?                           // Ethereal preview link
  createdAt     DateTime    @default(now())
  updatedAt     DateTime    @updatedAt
  @@unique([campaignId, toAddress])               // no duplicate recipient in a campaign
  @@index([userId, status, scheduledAt])
  @@index([userId, status, sentAt])
}

model SlackIntegration {
  id             String   @id @default(uuid())
  userId         String   @unique
  teamId         String
  teamName       String
  channelName    String
  webhookUrlEnc  String
  accessTokenEnc String
  active         Boolean  @default(true)
  connectedAt    DateTime @default(now())
}
```

UI status mapping: **Scheduled tab** = `SCHEDULED` + `SENDING` (show "Throttled" when `deferCount > 0`). **Sent tab** = `SENT` + `FAILED`.

---

## 5. Queues

`queues/names.ts`:
- `email-send` — one job per email. `jobId = email.id`. `attempts = SEND_MAX_ATTEMPTS`, exponential backoff 30s. `removeOnComplete: { age: 86400, count: 10000 }`, `removeOnFail: { age: 7*86400 }`.
- `slack-notify` — `{ userId, kind: 'SENDER_LIMIT' | 'TEST', payload }`. attempts 5, backoff 10s. `removeOnComplete: true`.
- `search-index` — `{ kind: 'EMAIL', emailId }` or `{ kind: 'CAMPAIGN', campaignId }`. `jobId = idx-email-<id>` / `idx-campaign-<id>`, `removeOnComplete: true` (so the id frees up for the next change). attempts 8, backoff 5s.

Use separate ioredis connections for Queue vs Worker (`maxRetriesPerRequest: null` for workers, per BullMQ docs). Avoid `:` in custom job ids.

---

## 6. Core flows

### 6.1 Schedule a campaign — `POST /api/campaigns`

Headers: `Idempotency-Key: <uuid>` (web generates one per compose session).
Body (zod schema in `packages/shared`):
```ts
{ senderId: string; subject: string (1..300); bodyHtml: string (≤100KB);
  startAt?: string /* ISO; absent = now */; delaySeconds: number (0..3600);
  hourlyLimit: number (1..10000); recipients: string[] (1..5000) }
```
Steps (`createCampaign.ts`):
1. Validate; normalize recipients (trim, lowercase, RFC-ish regex), dedupe, reject if 0 valid.
2. Clamp `hourlyLimit` to `MAX_EMAILS_PER_HOUR_PER_SENDER` (return a `warnings[]` entry if clamped).
3. Verify sender belongs to user. Sanitize HTML (`sanitize-html` allowlist).
4. **Planner** (pure, unit-tested): `plannedAt[i] = max(startAt, now) + i * delayMs`.
5. In one transaction: insert Campaign (unique `userId+idempotencyKey` → on conflict return the existing campaign with 200 instead of 201), `createMany` emails in chunks of 1000.
6. After commit: `addBulk` to `email-send` in chunks of 500 with `delay = plannedAt - now` and `jobId = email.id`. Enqueue one `search-index` CAMPAIGN job.
7. Respond `201 { campaignId, recipientCount, firstSendAt, lastPlannedAt, warnings }`.

If step 6 crashes after commit, reconciliation (6.4) recreates the jobs — no lost emails.

### 6.2 Send pipeline — `sendEmail.processor.ts`

```
process(job, token):
  email = load row (status, senderId, campaignId, scheduledAt)
  if email missing or status in (SENT, FAILED): return 'noop'               // idempotent
  if status == SENDING: markFailed(email, 'delivery_state_unknown'); return // see trade-off

  // --- throttle ---
  if !job.data.slotAt or job.data.slotAt > now + 50ms:
     r = reserveSlot(sender, campaign)                // Lua, §7
     if r.notify: enqueue slack-notify SENDER_LIMIT
     if r.slotAt > now + 50ms:
        job.updateData({ ...job.data, slotAt: r.slotAt })
        if r.deferred: UPDATE email SET scheduledAt = r.slotAt, deferCount += 1
        enqueue search-index EMAIL
        await job.moveToDelayed(r.slotAt, token)
        throw new DelayedError()                       // BullMQ: not a failure, not an attempt
  // (if job.data.slotAt <= now, the slot is already reserved — don't reserve again)

  // --- claim ---
  claimed = UPDATE email SET status=SENDING, claimToken=<job.id>#<attemptsStarted>
            WHERE id=? AND status=SCHEDULED RETURNING id
  if !claimed: return 'noop'

  // --- send ---
  try:
     info = transport(sender).sendMail({ from, to, subject, html, messageId: `<${email.id}@scheduler.local>` })
     UPDATE email SET status=SENT, sentAt=now(), messageId, previewUrl=getTestMessageUrl(info), claimToken=null
  catch err:
     isLast = job.attemptsMade + 1 >= job.opts.attempts
     if isLast: UPDATE status=FAILED, failedAt, error
     else:      UPDATE status=SCHEDULED, claimToken=null, error   // release claim for retry
     job.updateData({ ...job.data, slotAt: undefined })            // retry reserves a fresh slot
     throw err (unless isLast → return)
  finally: enqueue search-index EMAIL
```

Concurrency safety: the claim is a conditional UPDATE (only one runner can win), all throttle state lives in Redis behind one Lua script, transports are cached per sender in a `Map` (nodemailer `pool: true, maxConnections: 2`). Nothing relies on in-memory counters.

Graceful shutdown: on SIGINT/SIGTERM → `worker.close()` (waits for active jobs) → close Redis/Prisma → exit.

### 6.3 Restart behaviour
- Delayed jobs live in Redis (AOF) → API/worker restarts don't touch them; they fire at their timestamp.
- Jobs active during a crash become *stalled*; BullMQ re-queues them; the state machine makes the re-run a no-op or a conservative FAILED (never a second send).
- Emails already `SENT` are never re-sent: DB check first, plus `jobId` dedupe in BullMQ.

### 6.4 Boot-time reconciliation — `recovery/reconcile.ts` (worker start, once)
1. Acquire Redis lock `lock:reconcile` (`SET NX PX 60000`) — only one worker instance runs it.
2. Page through `Email WHERE status='SCHEDULED'` (batches of 1000, ordered by `scheduledAt`). For each, `queue.getJob(id)`; if missing, re-add with `delay = max(0, scheduledAt - now)`, same `jobId`.
3. `Email WHERE status='SENDING'` with no active job → mark `FAILED (delivery_state_unknown)`.
4. Log counts (`reconcile.readded`, `reconcile.unknown`).

This is a one-shot startup routine, not a scheduler.

---

## 7. Throttling: the slot-reservation Lua script

File: `modules/throttle/reserveSlot.lua`, loaded via `redis.defineCommand`. Uses `redis.call('TIME')` so every worker instance shares one clock.

Inputs: `senderId, campaignId, senderGapMs (MIN_SEND_GAP_MS), campaignGapMs (campaign.delayMs), senderMax, campaignMax, globalMax (0=off), windowMs`.

Keys (single-node Redis assumed; document that a cluster would need hash tags):
- `thr:nf:s:<sender>` — sender next-free timestamp
- `thr:nf:c:<campaign>` — campaign next-free timestamp
- `thr:cnt:s:<sender>:<w>`, `thr:cnt:c:<campaign>:<w>`, `thr:cnt:g:<w>` — window counters (`w = floor(t / windowMs)`)
- `thr:notified:s:<sender>:<w>` — Slack notified flag

Algorithm:
```
now   = TIME in ms
t     = max(now, GET nf:s, GET nf:c)
first = floor(t / W)
hitSender = false
for i = 1..10000:                       -- bounded
   w = floor(t / W)
   s = GET cnt:s:w ; c = GET cnt:c:w ; g = GET cnt:g:w
   if s < senderMax and c < campaignMax and (globalMax == 0 or g < globalMax): break
   if s >= senderMax: hitSender = true
   t = (w + 1) * W                      -- jump to start of next window
INCR cnt:s:w, cnt:c:w, (cnt:g:w if enabled); PEXPIREAT each at (w + 2) * W
SET nf:s = t + senderGapMs ; SET nf:c = t + campaignGapMs   (PEXPIRE 2*W)
reachedNow = (new value of cnt:s:w == senderMax)
notifyWindow = hitSender and first or (reachedNow and w) or nil
notify = notifyWindow and SET thr:notified:s:<sender>:<notifyWindow> 1 NX PX 2*W
return { t, deferred = (floor(t/W) > first), hitSender, notify }
```

Properties to state in the README:
- **Exact slots, no herd:** 1000 simultaneous jobs each get a distinct timestamp (spaced ≥ gap). Over-cap jobs are assigned slots in the next window(s), in reservation order ≈ planned order.
- **Never drops:** over-limit → `moveToDelayed` to the reserved slot. Never `fail`.
- **Multi-instance safe:** one atomic script; counters in Redis; Redis clock.
- **Effective limits:** `min(campaign.hourlyLimit, MAX_EMAILS_PER_HOUR_PER_SENDER)` per sender-campaign; plus sender cap across all campaigns on that sender; plus optional global cap.
- **Delay:** effective spacing = `max(MIN_SEND_GAP_MS for the sender, campaign delay)`. Chosen default: **min 2 s between sends per sender.**
- **Trade-off:** fixed clock windows (not sliding) — simple, predictable, can burst at a window boundary. Counters are incremented at reservation time; a crash after reserving overcounts by one (conservative).

### Load example for the README
1000 emails, same start, one sender, delay 0, cap 200/h, gap 2 s → emails 1–200 go out every 2 s from start (~6.7 min), Slack fires once when #200 is reserved, emails 201–400 are reserved from the start of the next hour, and so on — 5 windows total. API responds in well under a second (bulk insert + `addBulk`).

---

## 8. Elasticsearch

- Index `ES_INDEX` created on worker boot if missing. Mapping: `userId`, `campaignId`, `senderEmail`, `status` (keyword); `toAddress` (text + `.raw` keyword); `subject` (text); `bodyText` (text, HTML stripped, first 5KB); `scheduledAt`, `sentAt`, `createdAt` (date).
- `indexer.processor.ts`: EMAIL → read row from DB, `index` (upsert by id). CAMPAIGN → read all emails of campaign, `bulk` in chunks of 500.
- `GET /api/emails/search?q=&tab=scheduled|sent&cursor=` → `bool { filter: [userId, status ∈ tab], must: multi_match(q, fields: [subject^3, toAddress^2, bodyText], fuzziness: AUTO) }`, sorted by relevance then date. Return the same row DTO as the list endpoint.
- If ES is down: index jobs retry with backoff; search endpoint returns 503 with a clear message; lists (Postgres) keep working.
- `pnpm reindex`: drop + recreate index, bulk index every email from DB.

---

## 9. Slack integration

Setup (human): create a Slack app → OAuth & Permissions → add **`incoming-webhook`** scope → redirect URL `https://<tunnel>/api/integrations/slack/callback`. Run a tunnel to the web app (`cloudflared tunnel --url http://localhost:3000` or `ngrok http 3000`). Slack rejects non-HTTPS redirect URLs.

Endpoints:
- `GET /api/integrations/slack/status` → `{ connected, teamName?, channelName?, active? }`
- `GET /api/integrations/slack/connect` (auth) → 302 to `https://slack.com/oauth/v2/authorize?client_id&scope=incoming-webhook&redirect_uri&state=<JWT{userId, nonce}, 10 min>`
- `GET /api/integrations/slack/callback?code&state` (no session needed) → verify state JWT → `POST https://slack.com/api/oauth.v2.access` → upsert `SlackIntegration` (encrypt webhook URL + token, `active=true`) → 302 `${WEB_APP_URL}/scheduled?slack=connected`. On error → `?slack=error`.
- `DELETE /api/integrations/slack` → best-effort `auth.revoke`, delete row.
- `POST /api/integrations/slack/test` → enqueue a TEST message (handy for the demo).

Notifier (`notifier.processor.ts`):
- Load integration **at processing time** (no caching) → connect/disconnect takes effect immediately, no redeploy.
- No integration / inactive → complete the job silently (log at debug). Never throw.
- POST JSON to the webhook. On 403/404/410 (`invalid_token`, `no_service`, `channel_is_archived`…) → set `active=false`, complete. On 429/5xx → throw (retry).
- Message (`messages.ts`, Block Kit): sender address, limit `N/N`, window `HH:MM–HH:MM` in UTC, campaign subject, "queued emails resume at HH:MM".

---

## 10. Auth (Google)

- `GET /api/auth/google` → create `state` (random), store in short-lived signed httpOnly cookie `oauth_state`, redirect to `OAuth2Client.generateAuthUrl({ scope: ['openid','email','profile'], state, prompt: 'select_account' })`.
- `GET /api/auth/google/callback` → check state cookie, `getToken(code)`, `verifyIdToken` → upsert `User` by `sub` (name, email, picture) → set `sid` cookie (JWT HS256 `{ sub: userId }`, 7 days, httpOnly, sameSite=lax, secure in prod) → 302 `/scheduled`.
- `GET /api/auth/me` → `{ id, name, email, avatarUrl }` or 401.
- `POST /api/auth/logout` → clear cookie, 204.
- `requireAuth` middleware verifies `sid` and attaches `req.user`.
- Google Cloud setup (human): OAuth consent screen (External, Testing, add test users), Web client, redirect URI `http://localhost:3000/api/auth/google/callback`.

## 11. Senders (Ethereal)

- `GET /api/senders` → user's senders. If the user has none, provision `SENDERS_PER_USER` accounts with `nodemailer.createTestAccount()` (guarded by a Postgres advisory lock keyed on userId so double requests don't double-provision). Host `smtp.ethereal.email`, port 587.
- Store password encrypted (`lib/crypto.ts`, AES-256-GCM, `iv:tag:ciphertext` base64).
- Response DTO never contains credentials. Reviewers view sent mail through the `previewUrl` link on each Sent email.

## 12. Remaining API surface

| Method | Path | Notes |
|---|---|---|
| GET | `/api/emails?tab=scheduled\|sent&status=&cursor=&limit=25` | cursor = `(scheduledAt|sentAt, id)` keyset pagination. Scheduled sorted by `scheduledAt asc`, Sent by `sentAt desc`. |
| GET | `/api/emails/stats` | `{ scheduled, sent, failed }` for sidebar counts |
| GET | `/api/emails/:id` | detail incl. campaign subject/body, sender, previewUrl |
| GET | `/healthz` | DB + Redis + ES ping |
| — | `/admin/queues` | Bull Board (basic auth), all three queues, read-write |

Errors: one JSON shape `{ error: { code, message, details? } }` from `errorHandler.ts`. zod errors → 400.

---

## 13. Frontend

### 13.1 Design spec (from the Figma file — 7 frames)

Put PNG exports of all frames in `docs/figma/` and look at them before building each screen. Sample exact colors with Figma Dev Mode (inspect) when signed in; the tokens below are close approximations.

**Tokens** (`globals.css`, Tailwind v4 `@theme`):
- Primary green `#16A34A` (buttons, active text), light green surface `#ECF8EF` (active nav, Google button), green outline buttons (1px border, green text, fully rounded pill).
- Text `#111827` / muted `#6B7280` / faint `#9CA3AF`; borders `#E5E7EB`; app bg white; input bg `#F5F5F5`.
- Scheduled time pill: bg `#FFF1E6`, text `#C2410C`, clock icon, rounded-full, text-xs.
- Sent pill: bg `#F3F4F6`, text `#4B5563`. Failed pill: bg `#FEF2F2`, text `#B91C1C`.
- Font: Inter (next/font). Logo "ONB" in a pixel/dot-matrix display font (e.g. a Google pixel font) — bold, ~28px.
- Icons: lucide-react.

**Frame 1 — Login**: centered white card (light border, ~16px radius) on white page. Title "Login" (bold, ~24px). Full-width light-green button "Login with Google" with Google G icon. Divider text "or sign up through email". Inputs "Email ID", "Password" (grey filled). Full-width solid green "Login" button. → Google button is the real flow; email/password fields are rendered per design but submit shows a toast "Email sign-in isn't enabled — continue with Google" (document as trade-off).

**Frames 2 & 3 — Homepage (Scheduled / Sent)**: two-column layout.
- Left sidebar (~240px): Logo; user card (avatar, name, email, chevron → dropdown with **Connect Slack / Slack status** and **Logout**); green outline full-width "Compose" button; section label "CORE" (tiny uppercase muted); nav items "Scheduled" (clock icon, count right-aligned) and "Sent" (send icon, count); active item = light-green bg, darker text.
- Main: top toolbar with rounded search input ("Search", magnifier icon), filter icon button, refresh icon button. List rows (full width, bottom border, ~48px tall): `To: <recipient>` (medium) · pill (scheduled: clock + `Tue 9:15:12 AM`; sent: "Sent"/"Failed") · **Subject** `-` muted body snippet (single line, ellipsis) · star icon at far right (visual only).
- Row click → email detail.

**Frame 4 — Email detail**: header row `← <Subject> | <short id>` with star / archive / trash icons and user avatar on the right. Content column: sender avatar (initial in green circle), sender name + `<email>` muted, "to <recipient>" with caret, date right-aligned (`Nov 3, 10:23 AM`); body HTML; attachments area (not in scope — omit). Add status pill + "Open in Ethereal" link (previewUrl) under the header. Star/archive/trash: rendered disabled with tooltip "Not available" (trade-off).

**Frames 5–7 — Compose New Email**: header `← Compose New Email`; right side: paperclip icon (disabled — attachments out of scope), clock icon (opens Send Later popover), primary action pill **"Send"** (no time chosen → starts now) or **"Send Later"** (time chosen). Form rows with left labels:
- `From` — select pill showing sender email with chevron.
- `To` — recipient chips (green outline pills) showing first 3 + `+N` chip; typing an address + Enter/comma adds a chip; right-aligned green link "⬆ Upload List".
- `Subject` — borderless input with bottom border.
- `Delay between 2 emails` — small numeric input (seconds, placeholder `00`); `Hourly Limit` — small numeric input (placeholder `00`).
- Body — grey rounded editor area "Type Your Reply..." with toolbar: undo, redo, text size, **B** *I* U, align, line-height, ordered/bullet list, indent/outdent, quote, strikethrough (Tiptap + StarterKit + Underline + TextAlign).
- Send Later popover (white card, shadow, ~280px): title "Send Later"; "Pick date & time" input with calendar icon (native `datetime-local` styled); presets list "Tomorrow" (same time tomorrow), "Tomorrow, 10:00 AM", "Tomorrow, 11:00 AM", "Tomorrow, 3:00 PM"; footer "Cancel" text button + green outline "Done".
- Under the To row after upload: helper text "**N** email addresses detected" (+ "M invalid skipped" if any).

### 13.2 Behaviour
- **Data**: TanStack Query. `lib/api.ts` is a typed `fetch` wrapper (same-origin `/api`, `credentials: 'include'`, parses the shared error shape, throws `ApiError`). On 401 → redirect `/login`.
- **Lists**: `useInfiniteQuery` + "Load more" at the bottom; skeleton rows while loading; `EmptyState` (icon, title, subtitle, "Compose" CTA) when empty; error state with retry. Scheduled list auto-refetches every 15 s while the tab is focused (UI polling only — not scheduling).
- **Search**: debounced 300 ms; when `q` is non-empty the list switches to `/api/emails/search`; clear button restores the list.
- **Filter**: Sent tab → All / Sent / Failed; Scheduled tab → All / Throttled.
- **Compose**: lead file parsing in `leadParser.ts` (pure, unit-tested): accept `.csv`/`.txt`; Papaparse for CSV; collect every cell matching the email regex from any column, dedupe case-insensitive. Client validation mirrors the shared zod schema. Generate `Idempotency-Key` with `crypto.randomUUID()` once per form mount; disable submit while pending. On success: toast "Scheduled N emails — first send at …", navigate to `/scheduled`.
- **Slack card**: in user menu → "Connect Slack" (navigates to `/api/integrations/slack/connect`) or "Connected to #channel · Send test · Disconnect". Read `?slack=connected|error` query param to toast.
- **Auth guard**: `middleware.ts` redirects to `/login` if no `sid` cookie; `(app)/layout.tsx` fetches `/api/auth/me` for the user card.
- **Reusable UI**: every button/input/pill/popover comes from `components/ui`. No inline one-off styled buttons.
- Types: request/response types imported from `@app/shared`; component props typed explicitly.

---

## 14. Phases

> Rough budget ≈ 30–36 h of the 48 h. Commit at the end of every phase.

### Phase 1 — Scaffold & infra (1.5 h)
pnpm workspace, tsconfig base, eslint+prettier, `docker-compose.yml`, `.env.example`, empty apps, `packages/shared`.
**Done when:** `docker compose up -d` → all three healthy; `pnpm -r typecheck` passes.

### Phase 2 — Server foundation (2 h)
`config/env.ts`, pino logger, Prisma schema + first migration, Express app factory, error handler, `validate` middleware, `/healthz`, `server.ts` + `worker.ts` entrypoints with graceful shutdown.
**Done when:** `/healthz` reports db/redis/es ok; bad env crashes with a clear message.

### Phase 3 — Google auth (2 h)
§10. **Done when:** real Google login sets the cookie; `/api/auth/me` returns profile; logout works.

### Phase 4 — Senders (1.5 h)
`lib/crypto.ts` (+ tests), provisioning with advisory lock, transport cache, `GET /api/senders`.
**Done when:** first call creates 2 Ethereal senders; second call returns the same 2; parallel calls don't create 4.

### Phase 5 — Campaign scheduling (3 h)
Shared zod schemas, planner (+ tests), `createCampaign` (+ idempotency key), queue producers, list/stats/detail endpoints.
**Done when:** POST creates rows + delayed jobs (visible in Redis); same Idempotency-Key twice → one campaign; 1000 recipients respond < 1 s.

### Phase 6 — Worker & delivery state machine (3 h)
`sendEmail.processor.ts` without throttling yet, `WORKER_CONCURRENCY`, retries, previewUrl, graceful shutdown.
**Done when:** scheduled emails arrive in Ethereal at the planned time; killing the worker mid-run never produces a duplicate (check `messageId` uniqueness in Ethereal + DB).

### Phase 7 — Throttling (4 h)
`reserveSlot.lua` + wrapper + integration tests against real Redis (testcontainers or the compose Redis on a test DB index), wire into processor with `moveToDelayed` + `DelayedError`.
**Tests:** 1000 concurrent reservations → all timestamps distinct and ≥ gap apart; cap respected per window; deferred jobs land in later windows in order; two "instances" (two clients) share limits; notify flag set exactly once per sender/window.
**Done when:** with `RATE_WINDOW_MS=120000`, cap 5, 12 recipients → 5 sent, 7 deferred into the next window(s), none failed.

### Phase 8 — Persistence & reconciliation (1.5 h)
§6.4 + tests (delete a job from Redis → reconcile re-adds it; `SENDING` orphan → FAILED).
**Done when:** the restart demo in §16 works end-to-end.

### Phase 9 — Bull Board (0.5 h)
Mount at `/admin/queues` with basic auth, all three queues.

### Phase 10 — Elasticsearch (2.5 h)
§8 + `pnpm reindex`.
**Done when:** a new campaign is searchable by recipient, subject and body words within seconds; status changes reflect in search.

### Phase 11 — Slack (3 h)
§9. **Done when:** connect via real OAuth → test message arrives; hitting a sender cap posts one message per window; disconnect → caps hit silently with no errors; reconnect → messages resume without restarting anything.

### Phase 12 — Web scaffold & UI kit (2.5 h)
Next app, rewrites, tokens, fonts, `components/ui/*`, toast provider, query provider, `lib/api.ts`.

### Phase 13 — Login page (1 h)
Frame 1. Redirect to `/scheduled` when already logged in.

### Phase 14 — App shell & lists (3.5 h)
Sidebar, user menu (logout + Slack), Scheduled & Sent pages, toolbar (search, filter, refresh), loading/empty/error states, counts.

### Phase 15 — Compose (3.5 h)
Frames 5–7, lead parser (+ tests), Send Later popover, Tiptap editor, submit flow.

### Phase 16 — Email detail (1 h)
Frame 4.

### Phase 17 — Tests & load script (2 h)
- Server: planner, crypto, leadParser-equivalent server normalization, reserveSlot (integration), state machine (claim races with two concurrent calls), reconcile.
- `scripts/loadTest.ts`: create a 1000–5000 recipient campaign via the service layer with `SMTP_DRY_RUN=true`, print the slot distribution per window, assert no duplicates.

### Phase 18 — README & docs (2 h)
§15. Mermaid diagrams in `docs/architecture.md`.

### Phase 19 — Demo rehearsal (1 h)
Run §16 start to finish on a clean `docker compose down -v`.

---

## 15. README outline (write it in your own words)

1. What it is (2–3 sentences) + screenshot.
2. Quick start: prerequisites, `docker compose up -d`, env setup (Google, Slack + tunnel, Ethereal is automatic), `pnpm i`, `pnpm db:migrate`, `pnpm dev`. URLs: web :3000, API :4000, Bull Board :4000/admin/queues.
3. Ethereal: senders are auto-created per user; open "Open in Ethereal" on any sent email to view it.
4. Architecture: diagram; scheduling (delayed jobs, jobId = email id); persistence (AOF, reconciliation, state machine); rate limiting & delay (Lua slot reservation, chosen values: **2 s min gap per sender, 200/h per sender**, campaign limit from UI, optional global); concurrency (`WORKER_CONCURRENCY`, why it's safe); Slack; Elasticsearch.
5. Behaviour under load (the 1000-email example from §7).
6. Feature checklist mapped to the assignment (backend: scheduler, persistence, idempotency, rate limit, concurrency, delay, Slack, ES, Bull Board; frontend: Google login, dashboard, compose, tables, states).
7. Assumptions & trade-offs: at-most-once on crash mid-SMTP; fixed windows; single-node Redis keys; email/password login UI not wired; attachments and star/archive/delete out of scope; `RATE_WINDOW_MS` shortened only for the demo; Slack needs an HTTPS tunnel locally.
8. Testing: how to run unit/integration tests and the load script.

---

## 16. Demo script (≤ 5 min)

1. **Login** with Google → dashboard (name, email, avatar visible).
2. **Connect Slack** → OAuth consent → back to dashboard → "Send test" → show message in Slack.
3. **Compose**: upload `leads.csv` (15 addresses) → "15 email addresses detected" → subject/body → delay 5 s, hourly limit 5 → Send Later +2 min → Scheduled tab shows 15 rows.
4. **Bull Board**: 15 delayed jobs.
5. **Restart**: `Ctrl+C` the server and worker (optionally `docker compose restart redis`) → start again → Bull Board still shows the delayed jobs → at the scheduled time emails go out; Sent tab fills; open one in Ethereal.
6. **Rate limit** (env: `RATE_WINDOW_MS=120000`, `MAX_EMAILS_PER_HOUR_PER_SENDER=5`): after 5 sends the rest flip to "Throttled" with next-window times; Slack message arrives at that moment; next window they continue. Point out zero duplicates (`SELECT count(*), count(distinct "toAddress")`).
7. **Search**: type a recipient or subject word → Elasticsearch results.

---

## 17. Gotchas checklist

- BullMQ workers need `maxRetriesPerRequest: null` on their ioredis connection.
- `DelayedError` must be thrown after `moveToDelayed(ts, token)` — check the exact API in the installed BullMQ version.
- Custom job ids: strings, no `:`.
- Never `await` Slack or ES calls inside the send path — enqueue instead.
- Next.js rewrites forward `Set-Cookie` and 302s; keep all browser→API traffic on `/api/*` through Next.
- When testing Slack through the tunnel, Next dev may warn about cross-origin dev requests — add the tunnel host to `allowedDevOrigins` if needed.
- `sanitize-html` on the server for `bodyHtml`; `DOMPurify` before rendering in the detail page.
- Prisma `createMany` for bulk inserts; keep chunks ≤ 1000 to stay under the Postgres parameter limit.
- Times: store UTC; render in the browser's local zone.
