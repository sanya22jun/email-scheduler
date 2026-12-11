import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createThrottle,
  type SlotReservation,
  type ThrottleConfig,
} from '../../../src/modules/throttle/reserveSlot.js';

/**
 * The Lua script against real Redis. This file owns a dedicated DB index and flushes it
 * before every test, so nothing else (dev data, BullMQ test prefixes on DB 0) is touched.
 */
const THROTTLE_REDIS_URL = process.env.TEST_THROTTLE_REDIS_URL ?? 'redis://127.0.0.1:6379/15';
const HOUR = 3_600_000;

const clients: Redis[] = [];
function client() {
  const r = new Redis(THROTTLE_REDIS_URL, { maxRetriesPerRequest: 3 });
  clients.push(r);
  return r;
}
const main = client();

beforeEach(async () => {
  await main.flushdb();
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.quit()));
});

const cfg = (over: Partial<ThrottleConfig> = {}): ThrottleConfig => ({
  senderGapMs: 0,
  senderMax: 1_000_000,
  globalMax: 0,
  windowMs: HOUR,
  ...over,
});

const ids = () => ({ senderId: randomUUID(), campaignId: randomUUID() });

async function sequential(n: number, fn: () => Promise<SlotReservation>) {
  const out: SlotReservation[] = [];
  for (let i = 0; i < n; i++) out.push(await fn());
  return out;
}

/** Sizes of consecutive runs of the same window, e.g. [5, 5, 2]. */
function windowRuns(slots: SlotReservation[]) {
  const runs: number[] = [];
  let prev: number | null = null;
  for (const s of slots) {
    if (s.window === prev) runs[runs.length - 1]! += 1;
    else runs.push(1);
    prev = s.window;
  }
  return runs;
}

describe('reserveSlot (Lua, real Redis)', () => {
  it('1000 concurrent reservations for one sender: distinct slots, each ≥ gap apart', async () => {
    const throttle = createThrottle(main, cfg({ senderGapMs: 2000 }));
    const { senderId } = ids();
    // Different campaigns on the same sender: only the sender gap links them.
    const slots = await Promise.all(
      Array.from({ length: 1000 }, () =>
        throttle.reserve({
          senderId,
          campaignId: randomUUID(),
          campaignGapMs: 0,
          campaignMax: 1_000_000,
        }),
      ),
    );
    const times = slots.map((s) => s.slotAt).sort((a, b) => a - b);
    expect(new Set(times).size).toBe(1000);
    for (let i = 1; i < times.length; i++)
      expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(2000);
  });

  it('cap 5 per window, 12 reservations → windows hold 5/5/2, in reservation order', async () => {
    const throttle = createThrottle(main, cfg({ senderMax: 5 }));
    const { senderId, campaignId } = ids();
    const slots = await sequential(12, () =>
      throttle.reserve({ senderId, campaignId, campaignGapMs: 0, campaignMax: 100 }),
    );

    expect(windowRuns(slots)).toEqual([5, 5, 2]);
    // In order: slot times never go backwards, and each later window starts exactly on its boundary.
    for (let i = 1; i < slots.length; i++)
      expect(slots[i]!.slotAt).toBeGreaterThanOrEqual(slots[i - 1]!.slotAt);
    const w0 = slots[0]!.window;
    expect(slots[5]!.slotAt).toBe((w0 + 1) * HOUR);
    expect(slots[10]!.slotAt).toBe((w0 + 2) * HOUR);
    expect(slots.map((s) => s.deferred)).toEqual([...Array(5).fill(false), ...Array(7).fill(true)]);
    // #6 is the one that found window 0 full; #7–#10 follow it via the sender's next-free time.
    expect(slots.map((s) => s.hitSender)).toEqual([
      ...Array(5).fill(false),
      true,
      ...Array(4).fill(false),
      true,
      false,
    ]);
  });

  it('a campaign cap lower than the sender cap is respected', async () => {
    const throttle = createThrottle(main, cfg({ senderMax: 10 }));
    const { senderId, campaignId } = ids();
    const slots = await sequential(7, () =>
      throttle.reserve({ senderId, campaignId, campaignGapMs: 0, campaignMax: 3 }),
    );
    expect(windowRuns(slots)).toEqual([3, 3, 1]);
    // The campaign cap is not the sender cap: no Slack alert for it.
    expect(slots.some((s) => s.hitSender || s.notify)).toBe(false);

    // Another campaign on the same sender is not held to that campaign's cap. It does queue
    // behind the sender's timeline (one sender = one send timeline), landing in the last
    // booked window, which still has room under the sender cap of 10.
    const other = await throttle.reserve({
      senderId,
      campaignId: randomUUID(),
      campaignGapMs: 0,
      campaignMax: 3,
    });
    expect(other.window).toBe(slots[6]!.window);
    expect(other.deferred).toBe(true);
  });

  it('the campaign gap (user delay) spaces one campaign; the sender gap applies across campaigns', async () => {
    const throttle = createThrottle(main, cfg({ senderGapMs: 1000 }));
    const { senderId, campaignId } = ids();
    const a = await throttle.reserve({
      senderId,
      campaignId,
      campaignGapMs: 5000,
      campaignMax: 100,
    });
    const b = await throttle.reserve({
      senderId,
      campaignId,
      campaignGapMs: 5000,
      campaignMax: 100,
    });
    const c = await throttle.reserve({
      senderId,
      campaignId: randomUUID(),
      campaignGapMs: 0,
      campaignMax: 100,
    });
    expect(b.slotAt - a.slotAt).toBe(5000); // max(sender gap, campaign delay)
    expect(c.slotAt - b.slotAt).toBe(1000); // other campaign only waits for the sender gap
  });

  it('two separate clients ("two worker instances") share the same limits', async () => {
    const instanceA = createThrottle(client(), cfg({ senderMax: 5, senderGapMs: 100 }));
    const instanceB = createThrottle(client(), cfg({ senderMax: 5, senderGapMs: 100 }));
    const { senderId, campaignId } = ids();
    const input = { senderId, campaignId, campaignGapMs: 0, campaignMax: 100 };
    const slots = await Promise.all(
      Array.from({ length: 12 }, (_, i) => (i % 2 ? instanceA : instanceB).reserve(input)),
    );
    const sorted = [...slots].sort((x, y) => x.slotAt - y.slotAt);
    expect(windowRuns(sorted)).toEqual([5, 5, 2]);
    expect(new Set(slots.map((s) => s.slotAt)).size).toBe(12);
  });

  it('alerts once per sender, only about the window running now', async () => {
    const throttle = createThrottle(main, cfg({ senderMax: 5 }));
    const { senderId, campaignId } = ids();
    const slots = await sequential(12, () =>
      throttle.reserve({ senderId, campaignId, campaignGapMs: 0, campaignMax: 100 }),
    );
    // #5 uses up the current window. #10 fills the NEXT window, booked in advance: no alert.
    expect(slots.map((s, i) => (s.notify ? i + 1 : null)).filter(Boolean)).toEqual([5]);
    expect(slots[4]!.notifyWindow).toBe(slots[0]!.window);

    // Still the same window: another campaign on this sender finds it full, but it was announced.
    const again = await throttle.reserve({
      senderId,
      campaignId: randomUUID(),
      campaignGapMs: 0,
      campaignMax: 100,
    });
    expect(again.notify).toBe(false);

    // A different sender gets its own alert.
    const otherSender = ids();
    const other = await sequential(5, () =>
      throttle.reserve({ ...otherSender, campaignGapMs: 0, campaignMax: 100 }),
    );
    expect(other.filter((s) => s.notify)).toHaveLength(1);
  });

  it('a window booked in advance alerts once it is the current window and is hit again', async () => {
    const W = 3000;
    // Start just after a window boundary (Redis clock) so the first two land in one window.
    const [sec, micro] = await main.time();
    const redisNow = Number(sec) * 1000 + Math.floor(Number(micro) / 1000);
    await new Promise((r) => setTimeout(r, W - (redisNow % W) + 100));

    const throttle = createThrottle(main, cfg({ senderMax: 2, windowMs: W }));
    const { senderId, campaignId } = ids();
    const input = { senderId, campaignId, campaignGapMs: 0, campaignMax: 100 };
    const booked = await sequential(4, () => throttle.reserve(input));
    expect(booked.map((s) => s.notify)).toEqual([false, true, false, false]); // w0 now; w1 ahead

    // Wait until window 1 is running; the next reservation finds it full → one alert for it.
    await new Promise((r) => setTimeout(r, booked[2]!.slotAt - Date.now() + 150));
    const later = await throttle.reserve(input);
    expect(later.notify).toBe(true);
    expect(later.notifyWindow).toBe(booked[2]!.window);
    expect((await throttle.reserve(input)).notify).toBe(false);
  });

  it('concurrent callers on a full sender produce a single alert', async () => {
    const throttle = createThrottle(main, cfg({ senderMax: 3 }));
    const { senderId, campaignId } = ids();
    const input = { senderId, campaignId, campaignGapMs: 0, campaignMax: 100 };
    const slots = await Promise.all(Array.from({ length: 9 }, () => throttle.reserve(input)));
    expect(slots.filter((s) => s.notify)).toHaveLength(1);
  });

  it('the global cap (when > 0) applies across senders', async () => {
    const throttle = createThrottle(main, cfg({ senderMax: 100, globalMax: 4 }));
    const slots = await sequential(10, () =>
      throttle.reserve({ ...ids(), campaignGapMs: 0, campaignMax: 100 }),
    );
    expect(windowRuns(slots)).toEqual([4, 4, 2]);
    // Hitting the global cap is not a sender limit.
    expect(slots.some((s) => s.hitSender)).toBe(false);
  });

  it('uses the Redis clock and only books what it returns', async () => {
    const throttle = createThrottle(main, cfg({ senderGapMs: 2000, senderMax: 5 }));
    const [sec, micro] = await main.time();
    const redisNow = Number(sec) * 1000 + Math.floor(Number(micro) / 1000);
    const { senderId, campaignId } = ids();
    const s = await throttle.reserve({ senderId, campaignId, campaignGapMs: 0, campaignMax: 100 });
    expect(Math.abs(s.slotAt - redisNow)).toBeLessThan(1000);
    expect(s.senderCount).toBe(1);
    expect(await main.get(`thr:cnt:s:${senderId}:${s.window}`)).toBe('1');
    expect(Number(await main.get(`thr:nf:s:${senderId}`))).toBe(s.slotAt + 2000);
  });

  it('next-free keys outlive a slot several windows ahead', async () => {
    const W = 2000;
    const throttle = createThrottle(main, cfg({ senderMax: 1, windowMs: W, senderGapMs: 500 }));
    const { senderId, campaignId } = ids();
    const slots = await sequential(4, () =>
      throttle.reserve({ senderId, campaignId, campaignGapMs: 0, campaignMax: 100 }),
    );
    const last = slots.at(-1)!;
    const pttl = await main.pttl(`thr:nf:s:${senderId}`);
    const [sec, micro] = await main.time();
    const redisNow = Number(sec) * 1000 + Math.floor(Number(micro) / 1000);
    // Expires one window after slot + gap, not 2 × window from now.
    expect(redisNow + pttl).toBeGreaterThanOrEqual(last.slotAt + 500);
  });
});
