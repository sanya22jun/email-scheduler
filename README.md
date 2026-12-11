# Email Job Scheduler

A full-stack app for scheduling email campaigns. You sign in with Google, upload a list of
leads, write the email and pick when it goes out. The emails are sent through Ethereal (a
fake SMTP service) by BullMQ delayed jobs. Each sender gets a minimum gap between sends and
an hourly cap. The schedule survives restarts, and no email is ever sent twice.

![Scheduled list with throttled and scheduled emails](docs/screenshots/scheduled.jpg)

_Yellow pills are emails the hourly limit pushed into a later window; orange pills are
scheduled for later._

## Contents

- [Quick start](#quick-start)
- [Ethereal](#ethereal)
- [How it works](#how-it-works)
- [Behaviour under load](#behaviour-under-load)
- [Feature checklist](#feature-checklist)
- [Assumptions and trade-offs](#assumptions-and-trade-offs)
- [Testing](#testing)
- [Demo walkthrough](docs/demo/README.md)

## Quick start

**You need:** Node.js 20.11 or newer (developed on 24), pnpm 10 (`npm i -g pnpm@10`), and
Docker.

1. **Start Postgres, Redis and Elasticsearch.** Wait until all three are `healthy` in
   `docker compose ps`.

   ```sh
   docker compose up -d
   ```

2. **Install dependencies.** This also generates the Prisma client.

   ```sh
   pnpm install
   ```

   pnpm may warn `Ignored build scripts: msgpackr-extract`. That is an optional native
   speed-up for BullMQ; it works without it, so you can ignore the warning.

3. **Create the env files.** `.env.example` in the repo root explains every variable.

   ```sh
   cp apps/server/.env.example apps/server/.env
   cp apps/web/.env.example apps/web/.env.local
   ```

   In `apps/server/.env`, fill in:
   - `SESSION_SECRET`:
     `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
   - `APP_ENCRYPTION_KEY`:
     `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
   - `BULL_BOARD_PASS`: any password, for the queue dashboard.
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. In Google Cloud Console:
     - Create an OAuth consent screen (External, Testing) and add yourself as a test user.
     - Create a "Web application" client with the redirect URI
       `http://localhost:3000/api/auth/google/callback`.
   - Slack (optional; everything else works without it): see [Slack setup](#slack-setup).

4. **Create the database schema.**

   ```sh
   pnpm db:migrate
   ```

   Prisma may suggest upgrading to a new major version. Don't: versions are pinned on purpose
   (see [Changes from the original plan](#changes-from-the-original-plan)).

5. **Run the API, worker and web app.**

   ```sh
   pnpm dev
   ```

| What                    | URL                                                                    |
| ----------------------- | ---------------------------------------------------------------------- |
| Web app                 | http://localhost:3000                                                  |
| API                     | http://localhost:4000 (the browser reaches it through `/api` on :3000) |
| Bull Board (basic auth) | http://localhost:4000/admin/queues                                     |
| Health                  | http://localhost:4000/healthz                                          |

The browser only talks to Next.js. Next forwards `/api/*` to Express, so the session cookie
is first-party and no CORS is needed.

In dev mode Next.js compiles each page the first time you open it, so the first visit to a
page can take about 10 s.

If port 3000 or 4000 is already in use, an earlier `pnpm dev` is still running: stop it
first. Otherwise Next.js starts on 3001, where the Google and Slack redirect URLs don't
point, and the API fails to start.

### Slack setup

Slack only allows HTTPS redirect URLs, so you need a tunnel to the web app when running
locally.

1. Start a tunnel to the web app:

   ```sh
   cloudflared tunnel --url http://localhost:3000
   ```

2. Create a Slack app. Under **OAuth & Permissions**:
   - add the `incoming-webhook` scope;
   - add the tunnel origin as a redirect URL. Registering just the origin
     (`https://<tunnel>.trycloudflare.com`) works, because Slack accepts sub-paths of a
     registered URL.
3. Set these in `apps/server/.env`:
   - `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET`;
   - `SLACK_REDIRECT_URI=https://<tunnel>/api/integrations/slack/callback`.
4. Restart `pnpm dev`, open the user menu (top left) and choose **Connect Slack**.

A quick tunnel gets a new URL every time it starts. When that happens, register the new URL
in Slack and update `SLACK_REDIRECT_URI`.

## Ethereal

You don't need to set up SMTP. The first time a user opens the app, the server creates
`SENDERS_PER_USER` (2) Ethereal accounts for them. A Postgres advisory lock makes sure two
requests can't create four. Their passwords are stored encrypted (AES-256-GCM).

Ethereal accepts the mail but never delivers it. To see a sent email, open it from the Sent
tab and click **Open in Ethereal**.

## How it works

Diagrams for each flow are in [docs/architecture.md](docs/architecture.md).

The repo has three parts:

- **apps/server**: one TypeScript package with two entry points:
  - `server.ts`: the Express API, Google and Slack OAuth, and Bull Board;
  - `worker.ts`: the BullMQ workers for sending, Slack notifications and search indexing.
- **apps/web**: Next.js 15 (App Router), Tailwind 4 and TanStack Query.
- **packages/shared**: the zod schemas and types both sides use.

### Scheduling

`POST /api/campaigns` checks the request, then:

1. Normalises and dedupes the recipients.
2. Plans one send time per recipient: `start + i × delay`.
3. Writes the campaign and all its email rows in one transaction.
4. Adds one BullMQ **delayed job** per email, with `jobId = email.id`.

There is no cron job and nothing polls; BullMQ fires each job at its time.

The request needs an `Idempotency-Key` header. The compose page creates one key per visit,
so a double click or a retried request still makes only one campaign. Sending the same key
again returns the original campaign and re-adds any jobs that are missing.

### Persistence and no duplicates

Postgres is the source of truth. Each email row moves through
`SCHEDULED → SENDING → SENT | FAILED`, and every move is a conditional `UPDATE`:

- To send, a worker must first **claim** the row (`SCHEDULED → SENDING`). Only one runner
  can win that claim.
- A job that finds its row already `SENT` or `FAILED` does nothing.
- `jobId = email.id` stops BullMQ from holding two jobs for one email.

Redis runs with AOF and `noeviction`, so delayed jobs survive a Redis restart. When the
worker starts, it runs a one-time **reconciliation** under a Redis lock:

- If a `SCHEDULED` email has lost its job, the job is added again with the remaining delay.
- If a `SENDING` row has no job left (the process died mid-send), it is marked `FAILED`
  with `delivery_state_unknown` rather than sent again.

### Rate limiting and delay

Every email gets an exact send time from one atomic Redis Lua script
(`apps/server/src/modules/throttle/reserveSlot.lua`). The worker runs it when the email's
job comes due. The script applies all the limits at once:

| Limit                       | Value                                               | Set by                               |
| --------------------------- | --------------------------------------------------- | ------------------------------------ |
| Minimum gap per sender      | **2 s**                                             | `MIN_SEND_GAP_MS=2000`               |
| Hourly cap per sender       | **200**                                             | `MAX_EMAILS_PER_HOUR_PER_SENDER=200` |
| Gap within a campaign       | "Delay between 2 emails"                            | compose form                         |
| Hourly limit for a campaign | "Hourly Limit", lowered to the sender cap if higher | compose form                         |
| Global hourly cap           | off                                                 | `MAX_EMAILS_PER_HOUR_GLOBAL=0`       |
| Window length               | 1 hour                                              | `RATE_WINDOW_MS=3600000`             |

How the script behaves:

- The gap between two emails from one sender is the larger of the sender gap and the
  campaign delay.
- If the current window is full, the email gets a slot at the start of the next window that
  has room. The job moves back to BullMQ's delayed set (`moveToDelayed` + `DelayedError`).
  So nothing is dropped, no retry attempt is used up, and nothing polls.
- The Scheduled list shows the new time with a yellow **Throttled** pill.
- The script uses Redis's clock and keeps every counter in Redis, so several worker
  processes share the same limits.

### Concurrency

`WORKER_CONCURRENCY=5`: each worker process runs up to 5 sends at once. Raising it, or
running more worker processes, is safe because:

- the claim lets only one runner send each email;
- the Lua script hands out send slots one call at a time;
- nothing depends on counters held in a process's memory.

SMTP connections are pooled per sender.

### Slack

Connecting Slack uses OAuth v2 with the `incoming-webhook` scope. The callback comes back
through the tunnel, where the session cookie isn't present. So the user is identified by a
signed `state` JWT whose nonce works only once.

When a sender reaches its hourly cap in the window running now, the first job to notice
queues **one** Slack message for that sender and window. Slack messages go through their own
queue, so a slow or broken Slack never holds up sending. A webhook Slack has revoked is
marked inactive, and the user menu then offers **Reconnect**.

### Search

Changes to email rows queue a `search-index` job. That job re-reads the row from Postgres
and writes it to Elasticsearch, so a repeated or out-of-order job does no harm.

Search runs in ES; the result rows themselves come from Postgres. If ES is down, search
returns a clear 503 and the lists keep working. `pnpm reindex` rebuilds the index from
Postgres behind the `ES_INDEX` alias, then switches the alias over in one step.

## Behaviour under load

`pnpm load:test` creates one campaign through the service layer with `SMTP_DRY_RUN=true`.
It then reserves a slot for every email the way the worker does, using 5 parallel callers.
Measured on a Windows laptop with the Docker Compose services:

| Run                                  | Windows used | Emails per window | Gap between sends | Campaign insert | Slot reservations |
| ------------------------------------ | ------------ | ----------------- | ----------------- | --------------- | ----------------- |
| `--count 1000 --cap 200 --gap 2000`  | 5            | 200               | min 2.0 s         | 750 ms          | 780 ms            |
| `--count 5000 --cap 200 --gap 2000`  | 25           | 200               | min 2.0 s         | 2.6 s           | 4.4 s             |
| `--count 12 --cap 5 --window 120000` | 3            | 5 / 5 / 2         | min 2.0 s         | 77 ms           | 16 ms             |

"Campaign insert" covers the whole `createCampaign` call: all the rows plus one delayed job
per email. Every run also checked that:

- no two emails share a slot;
- no recipient is duplicated;
- no window goes over the cap;
- every email has exactly one job.

What that means for 1000 emails that all start at once:

- Emails 1–200 go out 2 s apart, taking about 6.6 minutes.
- When the 200th is booked in the window running now, Slack gets one message.
- Emails 201–400 start at the beginning of the next hour, and so on: 5 windows in all.

If the campaign starts late in a window, fewer than 200 fit before it ends, and the rest move
to the next window.

## Feature checklist

| Requirement                                                     | Where                                                                                                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Schedule emails via an API, without cron                        | `apps/server/src/modules/campaigns/createCampaign.ts`, `planner.ts`, `apps/server/src/queues/producers.ts` (BullMQ delayed jobs)           |
| Survives restarts                                               | Redis AOF in `docker-compose.yml`, `apps/server/src/modules/recovery/reconcile.ts`                                                         |
| No duplicate sends (idempotency)                                | `apps/server/src/modules/delivery/stateMachine.ts`, `sendEmail.processor.ts`, `jobId = email.id`, `Idempotency-Key` in `createCampaign.ts` |
| Hourly limit per sender, configurable                           | `apps/server/src/modules/throttle/reserveSlot.lua`, `reserveSlot.ts`, `MAX_EMAILS_PER_HOUR_PER_SENDER`                                     |
| Delay between emails                                            | same Lua script: `MIN_SEND_GAP_MS` and the campaign's delay                                                                                |
| Configurable worker concurrency                                 | `apps/server/src/worker.ts` (`WORKER_CONCURRENCY`)                                                                                         |
| Ethereal SMTP, several senders per user                         | `apps/server/src/modules/senders/provision.ts`, `transport.ts`, `apps/server/src/lib/crypto.ts`                                            |
| Slack alert when a sender hits its limit                        | `apps/server/src/http/routes/slack.ts`, `apps/server/src/modules/slack/*`, `apps/web/src/features/slack/*`                                 |
| Search (Elasticsearch)                                          | `apps/server/src/modules/search/*`, `apps/server/src/http/routes/search.ts`, `apps/server/scripts/reindex.ts`                              |
| Queue dashboard                                                 | `apps/server/src/queues/board.ts` (Bull Board behind basic auth)                                                                           |
| Google login                                                    | `apps/server/src/modules/auth/*`, `apps/server/src/http/routes/auth.ts`, `apps/web/src/features/auth/*`, `apps/web/src/middleware.ts`      |
| Dashboard: Scheduled and Sent lists with counts                 | `apps/web/src/features/emails/*`, `apps/web/src/components/layout/Sidebar.tsx`, `apps/server/src/modules/emails/queries.ts`                |
| Search, filter and refresh in the lists                         | `apps/web/src/features/emails/ListToolbar.tsx`, `useEmailSearch.ts`                                                                        |
| Compose: CSV/TXT lead upload, rich text, delay and hourly limit | `apps/web/src/features/compose/*` (`leadParser.ts`, `RecipientField.tsx`, `RichTextEditor.tsx`, `ComposeForm.tsx`)                         |
| Send later                                                      | `apps/web/src/features/compose/SendLaterPopover.tsx`, `sendLater.ts`                                                                       |
| Email detail with an Ethereal link                              | `apps/web/src/features/email-detail/*`, `GET /api/emails/:id`                                                                              |
| Loading, empty and error states                                 | `apps/web/src/features/emails/EmailList.tsx`, `emptyCopy.ts`, `apps/web/src/components/ui/{Skeleton,EmptyState}.tsx`                       |
| Load test                                                       | `apps/server/scripts/loadTest.ts`                                                                                                          |
| CI                                                              | `.github/workflows/ci.yml`                                                                                                                 |

## Assumptions and trade-offs

- **At most once if a process dies mid-send.** If it dies after the email row was claimed
  but before the result was saved, there's no way to know whether the SMTP server accepted
  the mail. The email is marked `FAILED` (`delivery_state_unknown`) rather than risk sending
  it twice.
- **Fixed windows, not sliding ones.** They are simple and predictable, but a sender can
  send a burst on both sides of a window boundary.
  - A slot is counted when it is reserved. If a process dies right after reserving, that
    window counts one email too many, which errs on the safe side.
- **One Redis node.** The throttle script's keys don't use hash tags, so Redis Cluster would
  need changes.
- **Email/password sign-in is shown as in the design but not wired up.** Only Google works;
  the form explains that.
- **Not built:**
  - attachments: the paperclip is disabled with a tooltip;
  - star, archive and delete on the email page: shown disabled with "Not available".
- **`RATE_WINDOW_MS` is 1 hour.** Shorten it only for a demo (for example 2 minutes with a
  cap of 5) to watch throttling happen quickly.
- **Slack needs an HTTPS tunnel locally,** and a quick tunnel's URL changes on every start.
- **Times are stored in UTC** and shown in the browser's time zone.

### Changes from the original plan

These came up during the build and are reflected in the code.

**Throttling**

- A job keeps the slot it reserved. If it wakes a little early, it waits for the same slot
  instead of reserving a second one, which would count it twice against the cap. Only an
  SMTP retry clears the slot.
- "Throttled" (`deferCount`) means the slot landed in a later window than the one running
  now. The plan compared against the first window the script looked at, which missed emails
  queued behind an already-deferred one.
- The Slack alert only covers the window running now. Windows booked in advance by a big
  campaign don't alert until they are current and hit again. In the 12-email demo this gives
  exactly one message.

**Reliability**

- Re-sending an `Idempotency-Key` also re-adds jobs for the campaign's still-`SCHEDULED`
  emails. This covers a crash between the database commit and the enqueue.
- Reconciliation looks at the job's state, not just whether a job exists:
  - a `completed` or `failed` job still holding a `SCHEDULED` email's id is replaced;
  - a `SENDING` row whose job still exists is left for the processor to resolve.
- An SMTP 5xx reply fails the email at once. Other errors retry up to `SEND_MAX_ATTEMPTS`
  with exponential backoff.

**Search**

- `ES_INDEX` is an alias over versioned indices. `pnpm reindex` builds a new index and
  switches the alias in one step, instead of dropping and recreating the index.
- Search also takes the list's status filter (sent, failed, throttled). ES picks and orders
  the ids, and the rows come from Postgres.

**Slack, auth and API**

- The Slack OAuth `state` is a JWT plus a nonce that Redis lets through only once.
- When the API sees an invalid session cookie, it clears it while answering 401. So the
  Next.js middleware only checks that the cookie exists, and the web app holds no secret.
- Health is served at `/api/healthz` as well as `/healthz`, so it is reachable through the
  Next.js proxy.
- The Sent tab and its count include failed emails.

**Stack**

- Libraries are pinned to the plan's major versions, because newer majors had changed the
  APIs the plan relies on.
- Versions in use: Express 5, Next.js 15.5 with React 19 and Tailwind 4, Tiptap 3, and
  Elasticsearch 8.19.2.

## Testing

The integration tests need the Docker Compose services running. They use their own database
(`scheduler_test`, created and migrated on first run), a separate Redis database for the
throttle tests, and private queue prefixes and ES aliases, so dev data is never touched.

```sh
pnpm test           # shared + web + server (unit and integration)
pnpm typecheck
pnpm lint
pnpm format:check
```

The server tests run against real Postgres, Redis and Elasticsearch. They cover:

- the planner;
- encryption;
- recipient normalisation;
- the Lua throttle (1000 concurrent reservations, caps, two clients sharing limits, one alert
  per window);
- claim races between concurrent runners;
- reconciliation;
- the worker against a real queue;
- the HTTP API, including idempotency and a 5000-recipient campaign.

The web tests cover:

- lead parsing;
- compose validation;
- the Send Later presets;
- the list helpers;
- the UI kit, rendered to static markup.

Load test:

```sh
pnpm load:test -- --count 1000 --cap 200 --gap 2000
pnpm load:test -- --help    # --window, --delay, --concurrency, --keep
```

It creates a throwaway user, reserves all slots, prints the distribution per window and
exits with code 1 if any check fails. It deletes everything it created unless `--keep` is
given, and its queues and Redis keys use a private prefix, so a running worker never sends
these emails.

CI (`.github/workflows/ci.yml`) runs format, typecheck, lint and the full test suite against
Postgres 16, Redis 7 and Elasticsearch 8.19.2 service containers. It runs on every push to
`main` and on every pull request.
