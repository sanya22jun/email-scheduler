import { Redis, type RedisOptions } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/**
 * - `client`: API side (queue producers, throttle script, health). Commands fail fast
 *   instead of hanging forever when Redis is down.
 * - `worker`: BullMQ Worker connections. BullMQ requires `maxRetriesPerRequest: null`
 *   for blocking commands.
 */
export type RedisRole = 'client' | 'worker';

const roleOptions: Record<RedisRole, RedisOptions> = {
  client: { maxRetriesPerRequest: 3 },
  worker: { maxRetriesPerRequest: null },
};

export function createRedis(role: RedisRole, name: string): Redis {
  const redis = new Redis(env.REDIS_URL, { ...roleOptions[role], connectionName: name });
  redis.on('error', (err) => logger.warn({ redis: name, err: err.message }, 'redis error'));
  return redis;
}
