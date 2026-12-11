import type { Redis } from 'ioredis';
import { createRedis } from '../lib/redis.js';

/**
 * Separate connections for producers and workers (plan §5):
 * - producers fail fast (API requests must not hang when Redis is down);
 * - workers use maxRetriesPerRequest: null, which BullMQ requires for blocking commands.
 */
export const queueConnection = (): Redis => createRedis('client', 'queues');
export const workerConnection = (name: string): Redis => createRedis('worker', name);
