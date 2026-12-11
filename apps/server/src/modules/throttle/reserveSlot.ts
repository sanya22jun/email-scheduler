import { readFileSync } from 'node:fs';
import type { Redis } from 'ioredis';

// Copied next to the compiled file by the build script, so this path works in src and dist.
const LUA = readFileSync(new URL('./reserveSlot.lua', import.meta.url), 'utf8');
const COMMAND = 'reserveSlot';

export interface ThrottleConfig {
  /** MIN_SEND_GAP_MS */
  senderGapMs: number;
  /** MAX_EMAILS_PER_HOUR_PER_SENDER */
  senderMax: number;
  /** MAX_EMAILS_PER_HOUR_GLOBAL, 0 = off */
  globalMax: number;
  /** RATE_WINDOW_MS */
  windowMs: number;
  /** Redis key prefix (default "thr"); tests use their own. */
  prefix?: string;
}

export interface ReserveInput {
  senderId: string;
  campaignId: string;
  /** The campaign's "delay between 2 emails". */
  campaignGapMs: number;
  /** The campaign's hourly limit (already clamped to the sender cap). */
  campaignMax: number;
}

export interface SlotReservation {
  /** Exact send time (epoch ms, Redis clock). */
  slotAt: number;
  /** The slot is in a later rate window than "now": the email is throttled. */
  deferred: boolean;
  /** The sender's cap was full in a window this reservation looked at. */
  hitSender: boolean;
  /** First caller to see this sender's cap reached in the window running now: one Slack alert. */
  notify: boolean;
  /** Window index of the slot (floor(slotAt / windowMs)). */
  window: number;
  /** Window the notification is about, when notify is true. */
  notifyWindow: number | null;
  /** Sender's count in the slot's window after this reservation. */
  senderCount: number;
}

type ReserveSlotCommand = (...args: (string | number)[]) => Promise<number[]>;

export interface Throttle {
  readonly config: Readonly<Required<ThrottleConfig>>;
  reserve(input: ReserveInput): Promise<SlotReservation>;
}

/** Registers the Lua script on `redis` (EVALSHA with automatic EVAL fallback) and wraps it. */
export function createThrottle(redis: Redis, cfg: ThrottleConfig): Throttle {
  const config = { prefix: 'thr', ...cfg };
  const client = redis as Redis & { [COMMAND]?: ReserveSlotCommand };
  if (typeof client[COMMAND] !== 'function') {
    redis.defineCommand(COMMAND, { lua: LUA, numberOfKeys: 0 });
  }
  const command = (client[COMMAND] as ReserveSlotCommand).bind(redis);

  return {
    config,
    async reserve(input) {
      const [slotAt, deferred, hitSender, notify, window, notifyWindow, senderCount] =
        await command(
          config.prefix,
          input.senderId,
          input.campaignId,
          config.senderGapMs,
          input.campaignGapMs,
          config.senderMax,
          Math.min(input.campaignMax, config.senderMax),
          config.globalMax,
          config.windowMs,
        );
      return {
        slotAt: slotAt!,
        deferred: deferred === 1,
        hitSender: hitSender === 1,
        notify: notify === 1,
        window: window!,
        notifyWindow: notifyWindow! >= 0 ? notifyWindow! : null,
        senderCount: senderCount!,
      };
    },
  };
}
