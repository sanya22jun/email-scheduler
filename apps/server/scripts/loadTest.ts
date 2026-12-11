// `pnpm load:test -- --count 1000 --cap 200 --gap 2000`
//
// Creates one campaign through the service layer (createCampaign: normalise → plan → one
// transaction → enqueue), then reserves a send slot for every email the way the worker does
// (WORKER_CONCURRENCY parallel callers, each running reserveSlot.lua for the next due email).
// Prints the slot distribution per rate window and fails (exit 1) if any rule is broken.
//
// Nothing is sent: SMTP_DRY_RUN is forced on, and queues + throttle keys use a private prefix
// so a running dev worker never sees these jobs. The throwaway user, sender, campaign and
// emails are deleted at the end unless --keep is given.
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';

process.env.SMTP_DRY_RUN = 'true';

// Imported after the env override: env.ts reads process.env when it loads.
const { env } = await import('../src/config/env.js');
const { logger } = await import('../src/lib/logger.js');
const { prisma } = await import('../src/lib/prisma.js');
const { createRedis } = await import('../src/lib/redis.js');
const { createSecretBox } = await import('../src/lib/crypto.js');
const { createCampaign } = await import('../src/modules/campaigns/createCampaign.js');
const { createThrottle } = await import('../src/modules/throttle/reserveSlot.js');
const { createProducers, queuePolicyFromEnv } = await import('../src/queues/producers.js');

// ---- arguments -----------------------------------------------------------------------------
// `pnpm load:test -- --count 1000` passes the `--` through; drop it so the flags still parse.
const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));
const { values: args } = parseArgs({
  args: argv,
  options: {
    count: { type: 'string', default: '1000' },
    cap: { type: 'string', default: String(env.MAX_EMAILS_PER_HOUR_PER_SENDER) },
    gap: { type: 'string', default: String(env.MIN_SEND_GAP_MS) },
    window: { type: 'string', default: String(env.RATE_WINDOW_MS) },
    delay: { type: 'string', default: '0' },
    concurrency: { type: 'string', default: String(env.WORKER_CONCURRENCY) },
    keep: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (args.help) {
  console.log(`Usage: pnpm load:test -- [options]
  --count N        recipients in the campaign (1–5000, default 1000)
  --cap N          emails per window per sender (default MAX_EMAILS_PER_HOUR_PER_SENDER=${env.MAX_EMAILS_PER_HOUR_PER_SENDER})
  --gap MS         minimum gap between two sends of one sender (default MIN_SEND_GAP_MS=${env.MIN_SEND_GAP_MS})
  --window MS      rate window length (default RATE_WINDOW_MS=${env.RATE_WINDOW_MS})
  --delay S        the campaign's "delay between 2 emails" in seconds (default 0)
  --concurrency N  parallel reservation callers (default WORKER_CONCURRENCY=${env.WORKER_CONCURRENCY})
  --keep           keep the throwaway user, campaign and emails in the database`);
  process.exit(0);
}

function int(name: string, raw: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    console.error(`--${name} must be an integer between ${min} and ${max} (got "${raw}")`);
    process.exit(2);
  }
  return n;
}
const count = int('count', args.count, 1, 5000);
const cap = int('cap', args.cap, 1, 10_000);
const gapMs = int('gap', args.gap, 0);
const windowMs = int('window', args.window, 1000);
const delaySeconds = int('delay', args.delay, 0, 3600);
const concurrency = int('concurrency', args.concurrency, 1, 1000);

// ---- helpers -------------------------------------------------------------------------------
const tag = randomUUID().slice(0, 8);
const prefix = `loadtest-${tag}`;
const fmtTime = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const fmtDur = (ms: number) =>
  ms < 1000
    ? `${ms} ms`
    : ms < 120_000
      ? `${(ms / 1000).toFixed(1)} s`
      : `${(ms / 60_000).toFixed(1)} min`;
const pad = (s: string | number, n: number) => String(s).padStart(n);

interface Slot {
  emailId: string;
  slotAt: number;
  window: number;
  deferred: boolean;
}

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failures.push(message);
};

// ---- run -----------------------------------------------------------------------------------
const redis = createRedis('client', 'load-test');
const producers = createProducers({ connection: redis, policy: queuePolicyFromEnv(env), prefix });
const throttle = createThrottle(redis, {
  senderGapMs: gapMs,
  senderMax: cap,
  globalMax: env.MAX_EMAILS_PER_HOUR_GLOBAL,
  windowMs,
  prefix,
});
const quiet = logger.child({}, { level: 'warn' });
let userId: string | null = null;

try {
  console.log(
    `\nLoad test ${tag}: ${count} recipients · cap ${cap}/window · gap ${gapMs} ms · ` +
      `window ${fmtDur(windowMs)} · campaign delay ${delaySeconds} s · ${concurrency} callers · SMTP_DRY_RUN=${env.SMTP_DRY_RUN}\n`,
  );

  // Throwaway tenant. The SMTP password is encrypted like a real one but never used.
  const secrets = createSecretBox(env.APP_ENCRYPTION_KEY);
  const user = await prisma.user.create({
    data: {
      googleSub: `load-test-${tag}`,
      email: `load-test-${tag}@example.test`,
      name: 'Load Test',
    },
  });
  userId = user.id;
  const sender = await prisma.sender.create({
    data: {
      userId: user.id,
      label: 'Load test sender',
      fromEmail: `sender-${tag}@example.test`,
      smtpHost: 'smtp.invalid',
      smtpPort: 587,
      smtpUser: `sender-${tag}`,
      smtpPassEnc: secrets.encrypt('unused'),
    },
  });

  // 1. Create the campaign through the service layer, timed.
  const recipients = Array.from(
    { length: count },
    (_, i) => `lead-${String(i).padStart(4, '0')}@load.test`,
  );
  const insertStarted = performance.now();
  const { response } = await createCampaign(
    { prisma, producers, logger: quiet, maxPerHourPerSender: cap },
    {
      userId: user.id,
      idempotencyKey: randomUUID(),
      request: {
        senderId: sender.id,
        subject: `Load test ${tag}`,
        bodyHtml: '<p>Load test</p>',
        delaySeconds,
        hourlyLimit: cap,
        recipients,
      },
    },
  );
  const insertMs = Math.round(performance.now() - insertStarted);

  // 2. Reserve slots like the worker: due emails in planned order, `concurrency` at a time.
  const campaign = await prisma.campaign.findUniqueOrThrow({
    where: { id: response.campaignId },
    select: { id: true, delayMs: true, hourlyLimit: true },
  });
  const emails = await prisma.email.findMany({
    where: { campaignId: campaign.id },
    orderBy: [{ plannedAt: 'asc' }, { seq: 'asc' }],
    select: { id: true },
  });
  const slots: Slot[] = [];
  let next = 0;
  const reserveStarted = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < emails.length) {
        const email = emails[next++]!;
        const r = await throttle.reserve({
          senderId: sender.id,
          campaignId: campaign.id,
          campaignGapMs: campaign.delayMs,
          campaignMax: campaign.hourlyLimit,
        });
        slots.push({ emailId: email.id, slotAt: r.slotAt, window: r.window, deferred: r.deferred });
      }
    }),
  );
  const reserveMs = Math.round(performance.now() - reserveStarted);

  // 3. Distribution per window.
  slots.sort((a, b) => a.slotAt - b.slotAt);
  const byWindow = new Map<number, Slot[]>();
  for (const s of slots) {
    const list = byWindow.get(s.window);
    if (list) list.push(s);
    else byWindow.set(s.window, [s]);
  }
  const firstWindow = slots[0]!.window;

  console.log('  window  window starts (UTC)   emails  first slot           last slot');
  console.log('  ------  -------------------  ------  -------------------  -------------------');
  for (const [w, list] of [...byWindow].sort((a, b) => a[0] - b[0])) {
    console.log(
      `  ${pad(`+${w - firstWindow}`, 6)}  ${fmtTime(w * windowMs)}  ${pad(list.length, 6)}  ` +
        `${fmtTime(list[0]!.slotAt)}  ${fmtTime(list.at(-1)!.slotAt)}`,
    );
  }

  let minGap = Number.POSITIVE_INFINITY;
  let maxGap = 0;
  for (let i = 1; i < slots.length; i++) {
    const g = slots[i]!.slotAt - slots[i - 1]!.slotAt;
    minGap = Math.min(minGap, g);
    maxGap = Math.max(maxGap, g);
  }
  const deferred = slots.filter((s) => s.deferred).length;
  const span = slots.at(-1)!.slotAt - slots[0]!.slotAt;

  console.log(`
  windows used          ${byWindow.size}
  emails / window       min ${Math.min(...[...byWindow.values()].map((l) => l.length))}, max ${Math.max(...[...byWindow.values()].map((l) => l.length))}
  gap between slots     min ${slots.length > 1 ? fmtDur(minGap) : '-'}, max ${slots.length > 1 ? fmtDur(maxGap) : '-'}
  deferred to a later window  ${deferred} of ${count}
  first → last slot     ${fmtDur(span)}
  campaign insert       ${insertMs} ms (createCampaign: ${count} rows + ${count} delayed jobs)
  slot reservations     ${reserveMs} ms (${Math.round((count / Math.max(reserveMs, 1)) * 1000)}/s)
`);

  // 4. Assertions.
  const dbRows = await prisma.email.count({ where: { campaignId: campaign.id } });
  const [row] = await prisma.$queryRaw<{ distinct: bigint }[]>`
    SELECT count(DISTINCT "toAddress") AS "distinct" FROM "Email" WHERE "campaignId" = ${campaign.id}`;
  const distinct = Number(row?.distinct ?? 0);
  const jobCounts = await producers.queues.emailSend.getJobCounts('delayed', 'waiting');

  check(dbRows === count, `${dbRows} email rows for ${count} recipients`);
  check(distinct === count, `no duplicate recipients (${distinct} distinct addresses)`);
  check(
    jobCounts.delayed! + jobCounts.waiting! === count,
    `${jobCounts.delayed! + jobCounts.waiting!} send jobs queued (jobId = email id)`,
  );
  check(slots.length === count, `${slots.length} slots reserved, one per email`);
  check(new Set(slots.map((s) => s.slotAt)).size === count, 'no duplicate slots');
  check(new Set(slots.map((s) => s.emailId)).size === count, 'no email got two slots');
  if (slots.length > 1) check(minGap >= gapMs, `every gap ≥ ${gapMs} ms (min ${minGap} ms)`);
  const overfull = [...byWindow.values()].filter((l) => l.length > cap).length;
  check(overfull === 0, `no window over the cap of ${cap}`);
  check(
    byWindow.size >= Math.ceil(count / cap),
    `at least ⌈${count}/${cap}⌉ = ${Math.ceil(count / cap)} windows`,
  );
} catch (err) {
  console.error(err);
  failures.push('the run threw');
} finally {
  // Private queues and throttle keys go away whatever happens.
  await Promise.all(
    Object.values(producers.queues).map((q) =>
      q.obliterate({ force: true }).catch(() => undefined),
    ),
  );
  let cursor = '0';
  do {
    const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', `${prefix}:*`, 'COUNT', 1000);
    cursor = nextCursor;
    if (keys.length > 0) await redis.del(...keys);
  } while (cursor !== '0');

  if (userId && !args.keep) {
    await prisma.email.deleteMany({ where: { userId } });
    await prisma.campaign.deleteMany({ where: { userId } });
    await prisma.sender.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
  } else if (userId) {
    console.log(`  kept: user ${userId} (googleSub load-test-${tag})`);
  }

  await producers.close();
  await redis.quit();
  await prisma.$disconnect();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exitCode = 1;
} else {
  console.log('\nAll checks passed.');
}
