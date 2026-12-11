# Architecture notes

## 1. Components

```mermaid
flowchart LR
  browser([Browser])

  subgraph web["apps/web · Next.js :3000"]
    pages[Pages: login, lists,<br/>compose, detail]
    rewrite["/api/* rewrite"]
  end

  subgraph server["apps/server"]
    api["server.ts · Express :4000<br/>REST API, Google + Slack OAuth,<br/>Bull Board /admin/queues"]
    worker["worker.ts · BullMQ workers<br/>email-send · slack-notify · search-index<br/>+ reconcile once on boot"]
  end

  pg[(PostgreSQL 16<br/>source of truth)]
  redis[(Redis 7, AOF<br/>delayed jobs + throttle keys)]
  es[(Elasticsearch 8<br/>search index)]
  ethereal[[Ethereal SMTP]]
  slack[[Slack incoming webhook]]
  google[[Google OAuth]]

  browser --> pages
  browser --> rewrite --> api
  api --> pg
  api -- enqueue jobs --> redis
  api -- search --> es
  api --> google
  worker -- jobs, Lua slots --> redis
  worker --> pg
  worker -- send --> ethereal
  worker -- alerts --> slack
  worker -- index --> es
```

The browser only talks to Next.js. Express is reached through the `/api/*` rewrite, so cookies
are first-party.

## 2. Schedule → send, with throttle deferral

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant API as API (createCampaign)
  participant PG as Postgres
  participant Q as Redis / BullMQ
  participant W as Worker (sendEmail.processor)
  participant L as reserveSlot.lua
  participant SMTP as Ethereal

  U->>API: POST /api/campaigns + Idempotency-Key
  API->>PG: one transaction: campaign + N email rows (SCHEDULED)
  API->>Q: addBulk N delayed jobs (jobId = email.id, delay = plannedAt − now)
  API-->>U: 201 { firstSendAt, lastPlannedAt, warnings }

  Note over Q: no cron, no polling: BullMQ fires each job at its time
  Q->>W: job due
  W->>PG: load row (SENT/FAILED → no-op)
  W->>L: reserve slot (sender gap, campaign gap, sender cap, campaign cap, global cap)
  L-->>W: slotAt, deferred, notify

  alt slot is later than now
    opt notify (cap reached in the window running now)
      W->>Q: enqueue slack-notify SENDER_LIMIT (once per sender + window)
    end
    W->>PG: scheduledAt = slotAt, deferCount += 1 if in a later window
    W->>Q: moveToDelayed(slotAt) + DelayedError (not an attempt)
    Q->>W: job due again at slotAt (keeps the same slot)
  end

  W->>PG: claim: UPDATE … SET SENDING WHERE status = SCHEDULED
  alt claim won
    W->>SMTP: sendMail (Message-ID built from email.id)
    W->>PG: SENT, messageId, previewUrl
  else claim lost
    W-->>Q: no-op (another runner has it)
  end
  W->>Q: enqueue search-index EMAIL
```

## 3. Restart and boot reconciliation

```mermaid
flowchart TD
  start(["worker.ts: ensure ES index,<br/>start the three workers"]) --> lock{"SET lock:reconcile NX<br/>(RECONCILE_LOCK_MS)"}
  lock -- held by another instance --> skip(["skip: that instance does it"])
  lock -- acquired --> page["page through SCHEDULED and SENDING rows"]
  page --> st{row status}

  st -- SCHEDULED --> job1{BullMQ job?}
  job1 -- missing --> readd["re-add, same jobId,<br/>delay = max(0, scheduledAt − now)"]
  job1 -- completed / failed --> replace["remove stale job, re-add"]
  job1 -- waiting / delayed / active --> leave1[leave it]

  st -- SENDING --> job2{BullMQ job?}
  job2 -- missing / completed / failed --> unknown["mark FAILED<br/>delivery_state_unknown<br/>(never send twice)"]
  job2 -- still present --> leave2["leave it: the stalled job re-runs<br/>and the processor fails it the same way"]

  readd & replace & leave1 & unknown & leave2 --> done(["log counts, release lock"])
```

Delayed jobs themselves live in Redis with AOF (`appendfsync everysec`, `noeviction`), so a
restart of the API, the worker or Redis keeps them. Reconciliation only repairs gaps; it runs
once per start and is not a scheduler. If it fails, the workers keep running and it is tried
again on the next start.

## 4. Slack OAuth with a signed state

```mermaid
sequenceDiagram
  autonumber
  actor U as User (browser)
  participant T as Tunnel (HTTPS)
  participant Web as Next.js :3000
  participant API as API
  participant R as Redis
  participant S as Slack
  participant PG as Postgres

  U->>Web: Connect Slack (full navigation)
  Web->>API: GET /api/integrations/slack/connect (session cookie)
  API->>R: SET slack:oauth:nonce:NONCE = userId, EX = OAUTH_STATE_TTL_SECONDS
  API-->>U: 302 slack.com/oauth/v2/authorize?scope=incoming-webhook&state = signed JWT {sub: userId, nonce}
  U->>S: approve, pick a channel
  S-->>U: 302 https://TUNNEL/api/integrations/slack/callback?code&state
  U->>T: callback (no session cookie on the tunnel host)
  T->>Web: forward
  Web->>API: /api/integrations/slack/callback
  API->>API: verify JWT (signature, expiry, audience)
  API->>R: GETDEL nonce: must equal sub (single use)
  API->>S: oauth.v2.access(code)
  S-->>API: bot token + incoming webhook (channel)
  API->>PG: upsert SlackIntegration (webhook + token encrypted, active = true)
  API-->>U: 302 WEB_APP_URL/scheduled?slack=connected (or ?slack=error)
  Note over U,Web: the app shows a toast and removes the parameter
```

The notifier loads the integration when each message is sent (no caching), so connecting or
disconnecting takes effect at once. A 403/404/410 from the webhook marks it inactive; a
429/5xx is retried by BullMQ.

## Throttling (rate limit + delay)

Every email gets its exact send time from one atomic Redis Lua script
(`apps/server/src/modules/throttle/reserveSlot.lua`), run by the worker when the email's job
comes due. The script reads Redis's own clock, so every worker instance shares one clock. It
applies, all at once:

- the per-sender minimum gap (`MIN_SEND_GAP_MS`);
- the campaign's own delay between emails;
- the per-sender cap (`MAX_EMAILS_PER_HOUR_PER_SENDER`);
- the campaign's hourly limit;
- an optional global cap.

Each limit is counted per fixed window of `RATE_WINDOW_MS`.

If the current window is full, the email gets a slot at the start of the next window that has
room. The job is moved back to BullMQ's delayed set for that slot (`moveToDelayed` +
`DelayedError`), so:

- nothing is dropped or failed;
- no attempt is used up;
- there is no polling.

Because Redis runs the script one call at a time, 1000 jobs that come due together get 1000
distinct, correctly spaced slots, even across several worker processes.

The Scheduled list always shows the real slot. An email that had to wait for a later window
is counted in `deferCount` and shows the "Throttled" pill. When a sender reaches its cap in
the window that is running now, the first job to notice queues one Slack message for that
sender and window. Windows booked in advance by a large campaign don't alert until they are
current and hit again.

Trade-off: fixed windows rather than sliding ones. They are simple and predictable, but they
can burst at a window boundary.

Single Redis node assumed: in Redis Cluster the script's keys would need hash tags.

## Persistence and boot reconciliation

Postgres is the source of truth and Redis holds the delayed jobs, persisted by AOF
(`appendfsync everysec`).

On every start the worker runs `reconcile` **once**, under a Redis lock
(`RECONCILE_LOCK_MS`). It is not a loop and not a poller. It handles each case as follows:

| Email status | BullMQ job                       | Action                                                                          |
| ------------ | -------------------------------- | ------------------------------------------------------------------------------- |
| `SCHEDULED`  | missing                          | Re-add with the same jobId and the remaining delay. An overdue email runs now.  |
| `SCHEDULED`  | `completed` or `failed`          | Remove the stale job, then re-add it.                                           |
| `SCHEDULED`  | `waiting`, `delayed` or `active` | Leave it.                                                                       |
| `SENDING`    | missing, `completed` or `failed` | Mark `FAILED` with `delivery_state_unknown`, so the email is never sent twice.  |
| `SENDING`    | still present                    | Leave it. When the stalled job runs again, the processor fails it the same way. |

It logs `reconcile.checked`, `reconcile.readded`, `reconcile.replaced` and `reconcile.unknown`.

### Manual restart test

1. Schedule 5 emails 2 minutes out.
2. Stop server + worker.
3. `docker compose restart redis`.
4. Start everything again.
5. Confirm the delayed jobs still exist and all 5 send once at the right time.

Last run (2026-12-11):

- The 5 emails were spaced 3 s apart, and 7 throttled emails were also waiting, so 12 jobs
  were delayed.
- The 12 delayed jobs were still there after the Redis restart (uptime 3 s).
- On start, reconcile checked 12 rows and re-added nothing.
- All 5 were `SENT` once, each with its own Message-ID, and with no failures.
