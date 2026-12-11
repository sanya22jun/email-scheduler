# Demo (≤ 5 minutes)

Shot list for the walkthrough in section 16 of the plan. The times come from a rehearsal on a
freshly wiped stack (`docker compose down -v`, then the README from a clean clone).

## Files

| File                | What it is                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| `leads-15.csv`      | 15 leads (Name, Company, Email) at `example.com`; all 15 are valid.                            |
| `demo.env.example`  | `RATE_WINDOW_MS=120000`, `MAX_EMAILS_PER_HOUR_PER_SENDER=5`: throttling in minutes, not hours. |
| `no-duplicates.sql` | The SQL that proves every recipient got exactly one email.                                     |

## Before you record (not timed)

1. Start the infrastructure: `docker compose up -d`, and wait for all three to be `healthy`.
2. Start a tunnel and point Slack at it. See [Slack setup](../../README.md#slack-setup).
3. Start the app with the demo overrides. Real environment variables win over
   `apps/server/.env`, so nothing has to be edited.
   - PowerShell:

     ```powershell
     $env:RATE_WINDOW_MS=120000; $env:MAX_EMAILS_PER_HOUR_PER_SENDER=5; pnpm dev
     ```

   - bash:

     ```sh
     RATE_WINDOW_MS=120000 MAX_EMAILS_PER_HOUR_PER_SENDER=5 pnpm dev
     ```

   Check that the worker's `worker ready` log line shows `perSenderCap: 5` and
   `rateWindowMs: 120000`.

4. Warm up the pages. Next.js dev compiles each page the first time it is opened (about 10 s),
   so sign in once and visit Scheduled, Sent, Compose and one email, then log out. Do the same
   again after the restart if you have a few seconds.
5. Open these and arrange them:
   - the app at http://localhost:3000;
   - Bull Board at http://localhost:4000/admin/queues;
   - the Slack channel;
   - a terminal in the repo root, for the restart and the SQL.

## Shot list

The order differs from section 16 of the plan. Compose comes first, so the send time arrives
while you show the restart, Slack and search, instead of making you wait for it.

**T** is the send time you pick in the Compose step.

| Time      | Step (plan §16)   | Do                                                                                                                                                                                                                                                                        | Show / say                                                                                                                                                                       |
| --------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:15 | Login (1)         | Click **Login with Google** and pick your account.                                                                                                                                                                                                                        | The dashboard, with your name, email and avatar in the sidebar.                                                                                                                  |
| 0:15–1:00 | Compose (3)       | **Compose** → **Upload List** → `docs/demo/leads-15.csv`. Type a subject and a body. Delay **5**, Hourly Limit **5**. Click the clock and set today with **the first whole minute at least 90 s away** (for example, at 10:00:20 pick 10:02) → **Done** → **Send Later**. | "15 email addresses detected in leads-15.csv". After submitting: a toast with the first send time, and 15 orange rows in Scheduled, 5 s apart.                                   |
| 1:00–1:15 | Bull Board (4)    | Switch to Bull Board → **email-send**.                                                                                                                                                                                                                                    | **Delayed: 15**, one job per email (jobId = email id).                                                                                                                           |
| 1:15–2:05 | Restart (5)       | In the `pnpm dev` terminal press **Ctrl+C**. Then run `docker compose restart redis` and the same start command as before. Wait for `reconcile finished` (about 35 s).                                                                                                    | The worker log: `reconcile.checked: 15`, `reconcile.readded: 0`: nothing was lost, because the jobs live in Redis with AOF. Refresh Bull Board: still **Delayed: 15**.           |
| 2:05–2:45 | Slack (2)         | Open the user menu (top left) → **Connect Slack** → choose the channel → **Allow**. Open the user menu again → **Send test message**.                                                                                                                                     | The "Slack connected" toast, the "Connected to #channel" line in the menu, and the test message arriving in Slack. This must be done before T + 20 s, when the alert fires.      |
| 2:45–T    | Search (7)        | In Scheduled, type `maria`, then `freight`.                                                                                                                                                                                                                               | Elasticsearch results: 1 row for the recipient, all 15 for the body word.                                                                                                        |
| T–T+0:50  | Rate limit (6)    | Clear the search and watch Scheduled and Sent; refresh if needed (the Scheduled list also updates every 15 s).                                                                                                                                                            | The first 5 go out 5 s apart. From T+25 s the other 10 turn yellow (**Throttled**) with times in the next 2-minute windows. One Slack alert arrives about the sender reaching 5. |
| +0:20     | Ethereal (5)      | **Sent** → open an email → **Open in Ethereal**.                                                                                                                                                                                                                          | The real message in Ethereal, with the same Message-ID.                                                                                                                          |
| +0:25     | No duplicates (6) | In the terminal run `cat docs/demo/no-duplicates.sql \| docker compose exec -T postgres psql -U app -d scheduler` (works in PowerShell and bash).                                                                                                                         | `emails = recipients = message_ids`, and the second query returns 0 rows. The remaining 10 go out in the next windows; the whole campaign finishes 3 min 20 s after T.           |

T lands between 2:30 and 3:30, depending on where in the minute you submit. So the demo ends
between about 4:05 and 5:05: submit compose promptly, and keep the Slack and search steps
short if T is early.

## What the rehearsal measured

| Step                                   | Result                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------- |
| `docker compose up -d` after `down -v` | all three healthy in about 39 s                                                         |
| `pnpm dev` from cold                   | API, worker and web ready in 39 s                                                       |
| Restart (Ctrl+C, restart Redis, start) | Redis back with all 15 delayed jobs; API and worker ready 33 s after starting again     |
| Sends                                  | 5 per 2-minute window, 5 s apart: 1:41:00–1:41:20, 1:42:00–1:42:20, 1:44:00–1:44:20     |
| Slack                                  | one alert flag, for the first window only                                               |
| `no-duplicates.sql`                    | 15 emails, 15 recipients, 15 Message-IDs, 15 sent, 10 throttled; 0 repeated Message-IDs |

The three batches landed in three consecutive windows. Windows are fixed 2-minute blocks of
the clock, so if T falls in the last 20 s of one, fewer than 5 fit before it ends and the rest
move to the next window.

## If something goes wrong

- **Port 3000 or 4000 is already in use:** an earlier `pnpm dev` is still running. Stop it
  first. Next.js would otherwise start on 3001, which the Google and Slack redirect URLs
  don't point at, and the API would fail to start.
- **No Throttled rows:** the overrides didn't reach the worker. Check the `worker ready` log
  line (step 3 above).
- **No Slack alert:** check that the user menu shows "Connected to #channel". If it shows
  **Reconnect Slack**, Slack has revoked the webhook; reconnect it.
