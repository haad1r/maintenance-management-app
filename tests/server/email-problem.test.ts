import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { addMember, type Client, makeOrg, testApp, type TestApp } from '../helpers/app';

let t: TestApp;
let admin: Client;
let n = 0;
beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  admin = await makeOrg(t, `Org ${++n}`);
});

type Row = Partial<typeof emailOutbox.$inferInsert>;
const write = (...rows: Row[]) =>
  t.db.insert(emailOutbox).values(rows.map((r, i) => ({ organizationId: admin.orgId, to: `person${i}@example.com`, subject: 'Hello', text: 'Hi', status: 'sent' as const, attempts: 1, ...r })));
const problem = async (who = admin) => {
  const r = await who.get('/emails/problem');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.problem;
};
const REFUSED = 'The email account refused the sign-in. Check SMTP_USER and SMTP_PASSWORD.';

it('says nothing while emails go out', async () => {
  expect(await problem()).toBeNull();
  await write({ status: 'sent' }, { status: 'sent' });
  expect(await problem()).toBeNull();
});

it('says why, and how many, once the latest tries fail', async () => {
  await write({ status: 'sent' }, { status: 'waiting', attempts: 2, error: REFUSED }, { status: 'failed', attempts: 6, error: REFUSED });
  expect(await problem()).toMatchObject({ error: REFUSED, count: 2 });
});

it('is over as soon as an email goes out again', async () => {
  await write({ status: 'failed', attempts: 6, error: REFUSED }, { status: 'sent' });
  expect(await problem()).toBeNull();
});

it('does not count emails that are only waiting for their first try, or held back on purpose', async () => {
  await write({ status: 'waiting', attempts: 0 }, { status: 'held', attempts: 0, error: 'This address may not be written to yet.' });
  expect(await problem()).toBeNull();
});

it("is only for those who look after the organization, and only about their own emails", async () => {
  await write({ status: 'failed', attempts: 6, error: REFUSED });
  const member = await addMember(t, admin.orgId);
  expect((await member.get('/emails/problem')).status).toBe(403);
  const other = await makeOrg(t, `Other ${n}`);
  expect(await problem(other)).toBeNull();
});
