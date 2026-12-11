import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildTestApp, fakeEthereal } from '../support/app.js';
import { createTestPrisma, createTestUser } from '../support/db.js';

const prisma = createTestPrisma();
afterAll(() => prisma.$disconnect());

async function signedInUser(sendersPerUser = 2) {
  const ethereal = fakeEthereal();
  const { app, sessions, secrets } = buildTestApp({
    prisma,
    createAccount: ethereal.createAccount,
    sendersPerUser,
  });
  const user = await createTestUser(prisma);
  const cookie = `sid=${await sessions.sign(user.id)}`;
  return { app, user, cookie, ethereal, secrets };
}

describe('GET /api/senders', () => {
  it('requires a session', async () => {
    const { app } = buildTestApp({ prisma });
    expect((await request(app).get('/api/senders')).status).toBe(401);
  });

  it('provisions 2 Ethereal senders on the first call and returns no credentials', async () => {
    const { app, user, cookie, ethereal } = await signedInUser();
    const res = await request(app).get('/api/senders').set('Cookie', cookie);

    expect(res.status).toBe(200);
    expect(res.body.senders).toHaveLength(2);
    expect(res.body.senders.map((s: { label: string }) => s.label)).toEqual([
      'Sender 1',
      'Sender 2',
    ]);
    for (const s of res.body.senders) {
      expect(Object.keys(s).sort()).toEqual(['fromEmail', 'id', 'label']);
      expect(s.fromEmail).toMatch(/@ethereal\.email$/);
    }
    expect(JSON.stringify(res.body)).not.toMatch(/pass|smtp/i);
    expect(ethereal.calls()).toBe(2);
    expect(await prisma.sender.count({ where: { userId: user.id } })).toBe(2);
  });

  it('stores the SMTP password encrypted', async () => {
    const { app, user, cookie, secrets } = await signedInUser();
    await request(app).get('/api/senders').set('Cookie', cookie);
    const rows = await prisma.sender.findMany({ where: { userId: user.id } });
    for (const row of rows) {
      expect(row).toMatchObject({ smtpHost: 'smtp.ethereal.email', smtpPort: 587 });
      expect(row.smtpPassEnc).not.toMatch(/^pass-/);
      expect(secrets.decrypt(row.smtpPassEnc)).toMatch(/^pass-\d+$/);
    }
  });

  it('returns the same senders on the second call without creating more', async () => {
    const { app, cookie, ethereal } = await signedInUser();
    const first = await request(app).get('/api/senders').set('Cookie', cookie);
    const second = await request(app).get('/api/senders').set('Cookie', cookie);
    expect(second.body).toEqual(first.body);
    expect(ethereal.calls()).toBe(2);
  });

  it('5 parallel first calls for a fresh user still end with exactly 2 senders', async () => {
    const { app, user, cookie, ethereal } = await signedInUser();
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => request(app).get('/api/senders').set('Cookie', cookie)),
    );

    for (const res of responses) expect(res.status).toBe(200);
    const ids = responses.map((r) => r.body.senders.map((s: { id: string }) => s.id).join(','));
    expect(new Set(ids).size).toBe(1); // every caller saw the same two senders
    expect(await prisma.sender.count({ where: { userId: user.id } })).toBe(2);
    expect(ethereal.calls()).toBe(2); // only one request ever talked to Ethereal
  });

  it('keeps labels in order past 9 senders', async () => {
    const { app, cookie } = await signedInUser(11);
    const res = await request(app).get('/api/senders').set('Cookie', cookie);
    expect(res.body.senders.map((s: { label: string }) => s.label)).toEqual(
      Array.from({ length: 11 }, (_, i) => `Sender ${i + 1}`),
    );
  });

  it("does not show another user's senders", async () => {
    const a = await signedInUser();
    const b = await signedInUser();
    const resA = await request(a.app).get('/api/senders').set('Cookie', a.cookie);
    const resB = await request(b.app).get('/api/senders').set('Cookie', b.cookie);
    const idsA = resA.body.senders.map((s: { id: string }) => s.id);
    const idsB = resB.body.senders.map((s: { id: string }) => s.id);
    expect(idsA.filter((id: string) => idsB.includes(id))).toEqual([]);
  });
});
