import { PrismaClient } from '@prisma/client';

/**
 * Integration tests use their own database next to the dev one, so tests never touch dev data.
 * Tests isolate themselves with fresh random user ids instead of truncating tables, so test
 * files can run in parallel.
 */
// 127.0.0.1 (not localhost): see the DATABASE_URL note in .env.example. An explicit pool size
// makes sure concurrency tests really run transactions in parallel and can catch races.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgres://app:app@127.0.0.1:5432/scheduler_test?connection_limit=10';

export function createTestPrisma(): PrismaClient {
  return new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
}

let counter = 0;
export async function createTestUser(prisma: PrismaClient) {
  counter += 1;
  const tag = `${Date.now()}-${process.pid}-${counter}-${Math.random().toString(36).slice(2, 8)}`;
  return prisma.user.create({
    data: { googleSub: `test-${tag}`, email: `user-${tag}@example.com`, name: `Test ${tag}` },
  });
}
