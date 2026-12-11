# Architecture notes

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
