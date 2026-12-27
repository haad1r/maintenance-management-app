import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { EventBus } from '../../src/server/core/events';
import { exportSchedules } from '../../src/server/db/schema/exportschedules';
import { memberships } from '../../src/server/db/schema/org';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { nextTime, sendExports } from '../../src/server/modules/exports/schedules';
import { addMember, makeOrg, ORIGIN, testApp, type Client, type Reply, type TestApp } from '../helpers/app';

let t: TestApp;
let a: Client;
beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t?.close());
beforeEach(async () => {
  t.clock.set('2026-12-15T15:00:00Z'); // Tuesday, 10:00 in New York
  a = await makeOrg(t);
});

const ok = (r: Reply, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
const schedule = (more: object = {}) => ({ name: 'Weekly work', settings: { kind: 'workorders', range: { preset: 'last_7_days' } }, every: 'week', weekday: 1, time: '08:00', recipientIds: [a.userId], ...more });
const add = async (more: object = {}, c = a) => ok(await c.post('/exports/schedules', schedule(more)), 201);
const look = () => sendExports({ db: t.db, clock: t.clock, events: new EventBus(), baseUrl: ORIGIN });
const emails = () => t.db.select().from(emailOutbox).where(eq(emailOutbox.organizationId, a.orgId));
const all = async (c = a) => ok(await c.get('/exports/schedules')).items;

test('the next time is on the clock here, also when the clocks change', () => {
  const next = (s: object, after: string) => nextTime({ weekday: null, monthDay: null, time: '08:00', ...s } as never, new Date(after), 'America/New_York').toISOString();
  expect(next({ every: 'day' }, '2026-12-15T12:59:00Z')).toBe('2026-12-15T13:00:00.000Z');
  expect(next({ every: 'day' }, '2026-12-15T13:00:00Z')).toBe('2026-12-16T13:00:00.000Z');
  expect(next({ every: 'week', weekday: 1 }, '2026-12-15T15:00:00Z')).toBe('2026-12-21T13:00:00.000Z');
  // 14 March 2027 is when the clocks go forward.
  expect(next({ every: 'day' }, '2027-03-13T14:00:00Z')).toBe('2027-03-14T12:00:00.000Z');
  // The 31st is the last day of every month.
  expect(next({ every: 'month', monthDay: 31 }, '2027-01-31T14:00:00Z')).toBe('2027-02-28T13:00:00.000Z');
  expect(next({ every: 'month', monthDay: 1 }, '2026-12-15T14:00:00Z')).toBe('2027-01-01T13:00:00.000Z');
});

test('people get one email with a link that opens the export, however long nobody looked', async () => {
  const helper = await addMember(t, a.orgId);
  const made = await add({ recipientIds: [a.userId, helper.userId] });
  expect(made).toMatchObject({ name: 'Weekly work', every: 'week', weekday: 1, active: true, nextAt: '2026-12-21T13:00:00.000Z', lastSentAt: null, recipients: [{ id: a.userId }, { id: helper.userId }], settings: { kind: 'workorders', procedure: 'summary' } });
  await look();
  expect(await emails()).toEqual([]);
  t.clock.set('2027-01-05T15:00:00Z');
  await look();
  await look();
  const sent = await emails();
  expect(sent).toHaveLength(2);
  expect(sent.map((m) => m.to).sort()).toEqual([a.email, helper.email].sort());
  expect(sent[0]!.subject).toBe('Weekly work is ready');
  const link = new URL(/http\S+/.exec(sent[0]!.text)![0]);
  expect(link.origin + link.pathname).toBe(`${ORIGIN}/reporting/exports`);
  expect(Object.fromEntries(link.searchParams)).toEqual({ kind: 'workorders', range: '2026-12-29~2027-01-05' });
  expect(sent[0]!.text).toContain('Work Order List, 12/29/2026 - 01/05/2027');
  expect((await all())[0]).toMatchObject({ nextAt: '2027-01-11T13:00:00.000Z', lastSentAt: '2027-01-05T15:00:00.000Z' });
});

test('nobody is written to who left or may not see it, and it stops when its owner leaves', async () => {
  const requester = await addMember(t, a.orgId, 'requester');
  const leaver = await addMember(t, a.orgId);
  await add({ every: 'day', recipientIds: [a.userId, requester.userId, leaver.userId] });
  const owned = ok(await leaver.post('/exports/schedules', schedule({ every: 'day', name: 'Left behind' })), 201);
  await t.db.update(memberships).set({ status: 'deactivated' }).where(eq(memberships.id, leaver.membershipId));
  t.clock.advance(24 * 3600_000);
  await look();
  expect((await emails()).map((m) => [m.to, m.subject])).toEqual([[a.email, 'Weekly work is ready']]);
  expect((await t.db.select().from(exportSchedules).where(eq(exportSchedules.id, owned.id)))[0]!.active).toBe(false);
  // Someone who runs the organization can take it over.
  expect((await all()).map((s: any) => s.name)).toEqual(['Left behind', 'Weekly work']);
  expect(ok(await a.patch(`/exports/schedules/${owned.id}`, schedule({ every: 'day', name: 'Left behind' })))).toMatchObject({ active: true, createdBy: { id: a.userId } });
  t.clock.advance(24 * 3600_000);
  await look();
  expect((await emails()).map((m) => m.subject)).toContain('Left behind is ready');
});

test('it can be changed, paused and deleted by its owner', async () => {
  const other = await addMember(t, a.orgId);
  const made = await add({}, other);
  const third = await addMember(t, a.orgId);
  expect(await all(third)).toEqual([]);
  expect((await third.patch(`/exports/schedules/${made.id}`, schedule())).status).toBe(404);
  expect((await third.del(`/exports/schedules/${made.id}`)).status).toBe(404);
  expect(ok(await other.patch(`/exports/schedules/${made.id}`, schedule({ every: 'month', monthDay: 1, active: false })))).toMatchObject({ every: 'month', monthDay: 1, weekday: null, active: false });
  t.clock.advance(60 * 24 * 3600_000);
  await look();
  expect(await emails()).toEqual([]);
  // Started again, it does not make up for what was missed.
  expect(ok(await other.patch(`/exports/schedules/${made.id}`, schedule({ every: 'month', monthDay: 1 })))).toMatchObject({ active: true, nextAt: '2027-03-01T13:00:00.000Z' });
  await look();
  expect(await emails()).toEqual([]);
  ok(await a.del(`/exports/schedules/${made.id}`));
  expect(await all(other)).toEqual([]);
});

test('what cannot work is refused', async () => {
  const stranger = await makeOrg(t);
  const refused = async (more: object, field: string, c = a) => {
    const r = await c.post('/exports/schedules', schedule(more));
    expect(r.status, JSON.stringify(more)).toBe(422);
    expect(Object.keys(r.body.error.fields)).toContain(field);
  };
  await refused({ name: ' ' }, 'name');
  await refused({ recipientIds: [] }, 'recipientIds');
  await refused({ recipientIds: [stranger.userId] }, 'recipientIds');
  await refused({ weekday: null }, 'weekday');
  await refused({ every: 'month', monthDay: 32 }, 'monthDay');
  // The same days every week would be the same list every week.
  await refused({ settings: { kind: 'workorders', range: { from: '2026-12-01', to: '2026-12-31' } } }, 'settings.range');
  await add({ settings: { kind: 'assets', range: { from: '2026-12-01', to: '2026-12-31' } } });
  expect((await (await addMember(t, a.orgId, 'requester')).post('/exports/schedules', schedule())).status).toBe(403);
});

test('the link keeps the days it was sent for', async () => {
  await add({ every: 'month', weekday: null, monthDay: 1, settings: { kind: 'workorders', range: { preset: 'last_month' } } });
  // Still the evening of 31 December in New York, then the morning after.
  t.clock.set('2027-01-01T03:00:00Z');
  await look();
  expect(await emails()).toEqual([]);
  t.clock.set('2027-01-01T13:00:00Z');
  await look();
  expect((await emails())[0]!.text).toContain('range=2026-12-01%7E2026-12-31');
});

test('it says who cannot get it, and that nothing was sent', async () => {
  const requester = await addMember(t, a.orgId, 'requester');
  const made = await add({ every: 'day', recipientIds: [requester.userId] });
  expect(made.unreached).toEqual([requester.userId]);
  t.clock.advance(24 * 3600_000);
  await look();
  expect(await emails()).toEqual([]);
  expect((await all())[0]).toMatchObject({ lastSentAt: null, active: true, unreached: [requester.userId], nextAt: '2026-12-17T13:00:00.000Z' });
});

test('whoever starts it again takes over from an owner who may no longer see the list', async () => {
  const owner = await addMember(t, a.orgId);
  const made = await add({ every: 'day' }, owner);
  expect(made.ownerMayGet).toBe(true);
  const requester = await addMember(t, a.orgId, 'requester');
  const [role] = await t.db.select({ roleId: memberships.roleId }).from(memberships).where(eq(memberships.id, requester.membershipId));
  await t.db.update(memberships).set(role!).where(eq(memberships.id, owner.membershipId));
  t.clock.advance(24 * 3600_000);
  await look();
  expect((await all())[0]).toMatchObject({ active: false, ownerMayGet: false, createdBy: { id: owner.userId } });
  expect(ok(await a.patch(`/exports/schedules/${made.id}`, schedule({ every: 'day' })))).toMatchObject({ active: true, ownerMayGet: true, createdBy: { id: a.userId } });
  t.clock.advance(24 * 3600_000);
  await look();
  expect(await emails()).toHaveLength(1);
});
