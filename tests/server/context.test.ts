import { afterAll, beforeAll, expect, test } from 'vitest';
import { recordActivity } from '../../src/server/core/activity';
import { inTx, scoped } from '../../src/server/core/context';
import { activity } from '../../src/server/db/schema/activity';
import { roles } from '../../src/server/db/schema/roles';
import { makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { ctxFor } from '../helpers/ctx';

let t: TestApp;
let a: Client;
let b: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  b = await makeOrg(t, 'B');
});
afterAll(() => t?.close());

test('scoped returns only live records of the same organization', async () => {
  const ctx = await ctxFor(t, a);
  const [gone] = await t.db.insert(roles).values({ organizationId: a.orgId, name: 'Gone', permissions: [], deletedAt: new Date() }).returning();
  const rows = await t.db.select().from(roles).where(scoped(ctx, roles));
  expect(rows.length).toBe(3);
  expect(rows.every((r) => r.organizationId === a.orgId)).toBe(true);
  expect(rows.some((r) => r.id === gone!.id)).toBe(false);
  expect(b.orgId).not.toBe(a.orgId);
});

test('an error inside inTx undoes the change and its activity', async () => {
  const ctx = await ctxFor(t, a);
  const before = await t.db.$count(activity);
  await expect(
    inTx(ctx, async (tx) => {
      await tx.db.insert(roles).values({ organizationId: a.orgId, name: 'Half done', permissions: [] });
      await recordActivity(tx, { subjectType: 'role', subjectId: crypto.randomUUID(), verb: 'created' });
      throw new Error('stop');
    }),
  ).rejects.toThrow('stop');
  expect(await t.db.$count(activity)).toBe(before);
  const names = (await t.db.select().from(roles)).map((r) => r.name);
  expect(names).not.toContain('Half done');
});

test('recordActivity stores who, when and what changed', async () => {
  const ctx = await ctxFor(t, a);
  const subjectId = crypto.randomUUID();
  await inTx(ctx, (tx) => recordActivity(tx, { subjectType: 'role', subjectId, verb: 'updated', changes: { name: { from: 'x', to: 'y' } } }));
  const row = (await t.db.select().from(activity)).find((r) => r.subjectId === subjectId)!;
  expect(row).toMatchObject({ organizationId: a.orgId, actorId: a.userId, verb: 'updated', changes: { name: { from: 'x', to: 'y' } } });
  expect(row.createdAt).toEqual(t.clock.now());
});
