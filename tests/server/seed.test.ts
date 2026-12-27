import { execFileSync } from 'node:child_process';
import { expect, test } from 'vitest';
import { SAMPLE_EMAIL, SAMPLE_PASSWORD, seedSample } from '../../src/server/cli/sample';
import { addRequestSamples } from '../../src/server/cli/sample-requests';
import { addLibrarySamples } from '../../src/server/cli/sample-library';
import { addStockSamples } from '../../src/server/cli/sample-stock';
import { addReportSamples } from '../../src/server/cli/sample-reports';
import { addCustomerSamples } from '../../src/server/cli/sample-customers';
import { addPlanningSamples } from '../../src/server/cli/sample-planning';
import { runPlans } from '../../src/server/modules/plans/job';
import { users } from '../../src/server/db/schema/auth';
import { Client, makeOrg, ORIGIN, testApp } from '../helpers/app';

const total = async (c: Client, path: string) => (await c.get(`${path}${path.includes('?') ? '&' : '?'}limit=1`)).body.total;

// Months of work take some 250 saves, which is slow while other tests run beside it.
test('fills an empty database with a building to try things on, once', { timeout: 120_000 }, async () => {
  const t = await testApp();
  try {
    await seedSample(t.db, t.clock.now());
    const admin = new Client(t.app);
    expect((await admin.signIn(SAMPLE_EMAIL, SAMPLE_PASSWORD)).status).toBe(200);
    for (const [path, count] of [['/people', 8], ['/teams', 3], ['/locations', 31], ['/assets', 15], ['/categories', 10], ['/vendors', 8], ['/workorders', 89], ['/requests', 5], ['/portals', 1], ['/procedures', 3], ['/procedures?tab=drafts', 1], ['/templates', 4], ['/parts', 10], ['/purchaseorders', 5], ['/meters', 3], ['/automations', 2], ['/plans', 2], ['/customers', 2], ['/quotes', 3], ['/rotations', 2]] as const) {
      expect([path, await total(admin, path)]).toEqual([path, count]);
    }
    const people = (await admin.get('/people')).body.items;
    expect(people.every((p: any) => p.email.endsWith('@example.com'))).toBe(true);
    expect(new Set(people.map((p: any) => p.role.name)).size).toBe(3);

    const work = (await admin.get('/workorders?limit=100&sort=createdAt:asc')).body.items;
    const days = (work.map((w: any) => Date.parse(w.createdAt)) as number[]).sort((a, b) => a - b);
    expect((days.at(-1)! - days[0]!) / 86_400_000).toBeGreaterThan(100);
    expect(days.at(-1)!).toBeLessThanOrEqual(t.clock.now().getTime());
    expect(new Set(work.map((w: any) => w.status))).toEqual(new Set(['open', 'on_hold', 'in_progress', 'done']));
    expect(work.some((w: any) => w.overdue)).toBe(true);
    for (const w of work.filter((x: any) => x.status === 'done')) {
      expect(Date.parse(w.completedAt)).toBeGreaterThan(Date.parse(w.createdAt));
      expect(Date.parse(w.completedAt)).toBeLessThanOrEqual(t.clock.now().getTime());
    }
    await expect(seedSample(t.db, t.clock.now())).rejects.toThrow('already holds an organization');
    const repeating = work.filter((w: any) => w.recurrence);
    expect(new Set(repeating.map((w: any) => w.status))).toEqual(new Set(['open', 'done']));
    expect(work.filter((w: any) => w.subs.length)).toHaveLength(1);
    expect(new Set((await admin.get('/requests')).body.items.map((r: any) => r.status))).toEqual(new Set(['pending', 'approved', 'declined']));
    const chats = (await admin.get('/conversations')).body.items;
    expect(new Set(chats.map((c: any) => c.kind))).toEqual(new Set(['all', 'team', 'direct', 'group']));
    expect(chats.some((c: any) => c.unread > 0)).toBe(true);
    expect((await admin.get('/threads')).body.items).toHaveLength(1);
    expect(work.filter((w: any) => w.shared)).toHaveLength(1);
    expect(work.filter((w: any) => w.procedure).length).toBeGreaterThan(1);
    // Months of work would otherwise bury the bell and the Email Log.
    const { count } = (await admin.get('/notifications/unread-count')).body;
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(10);
    expect(await total(admin, '/emails')).toBeLessThan(5);
    // A sample folder made before there were requests gets them once, and keeps everything else.
    await addRequestSamples(t.db, t.clock.now());
    await addLibrarySamples(t.db, t.clock.now());
    await addStockSamples(t.db, t.clock.now());
    await addPlanningSamples(t.db, t.clock.now());
    await addReportSamples(t.db, t.clock.now());
    await addCustomerSamples(t.db, t.clock.now());
    // The app looks at the plans as soon as it opens, which must not add to them.
    await runPlans({ db: t.db, clock: t.clock, events: t.app.events, baseUrl: ORIGIN });
    expect([await total(admin, '/workorders'), await total(admin, '/requests'), await total(admin, '/procedures'), await total(admin, '/parts')]).toEqual([89, 5, 3, 10]);
    expect(work.filter((w: any) => w.plan).map((w: any) => w.title).sort()).toEqual(['Generator service: Oil and filter', 'Rooftop unit care: Monthly, Quarterly', 'Rooftop unit care: Monthly, Quarterly']);
    expect(work.filter((w: any) => w.automation).map((w: any) => w.title)).toEqual(['Check the walk-in cooler']);
    expect((await admin.get('/meters')).body.items.filter((m: any) => m.overdue).map((m: any) => m.name)).toEqual(['Water Meter']);
    const orders = (await admin.get('/purchaseorders')).body.items;
    expect(new Set(orders.map((o: any) => o.status))).toEqual(new Set(['complete', 'partially_fulfilled', 'rejected', 'approved', 'requested']));
    const stock = (await admin.get('/parts?limit=100')).body.items;
    expect(stock.filter((p: any) => p.needsRestock).map((p: any) => p.name).sort()).toEqual(['AA battery', 'Dishwasher door seal']);
    expect(stock.find((p: any) => p.name.startsWith('Air filter')).quantity).toBe(22);
    const costs = (await Promise.all(work.filter((w: any) => w.status === 'done').map((w: any) => admin.get(`/workorders/${w.id}/costs`)))).map((r) => r.body.totals.totalCents);
    expect(costs.filter((c) => c > 0)).toHaveLength(4);
    const health = (await admin.get(`/reports/health?range=${encodeURIComponent('{"preset":"last_3_months"}')}`)).body;
    expect(health.totals.failures).toBeGreaterThan(5);
    expect(health.reasons.map((r: any) => r.reason)).toContain('Worn part');
    expect(await total(admin, '/dashboards')).toBe(1);
    expect((await admin.get('/exports/schedules')).body.items).toHaveLength(1);
    const quotes = (await admin.get('/quotes')).body.items;
    expect(quotes.map((q: any) => q.status).sort()).toEqual(['approved', 'draft', 'sent']);
    expect(quotes.find((q: any) => q.status === 'approved')).toMatchObject({ signedName: 'Dana Reed', decidedBy: null, workOrder: null });
    const load = (await admin.get(`/workorders/workload?on=${t.clock.now().toISOString().slice(0, 10)}`)).body;
    expect(load.people.filter((p: any) => p.days.some((d: any) => d.plannedMinutes > 0)).map((p: any) => p.person.name)).toEqual(expect.arrayContaining(['Casey Field', 'Jordan Lake', 'Morgan Hill', 'Taylor Brooks']));
  } finally {
    await t.close();
  }
});

test('leaves a database that is in use alone', async () => {
  const t = await testApp();
  try {
    const admin = await makeOrg(t);
    await expect(seedSample(t.db, t.clock.now())).rejects.toThrow('already holds an organization');
    expect(await total(admin, '/locations')).toBe(0);
  } finally {
    await t.close();
  }
});

test('refuses to touch a live database', () => {
  const run = () =>
    execFileSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/server/cli/seed.ts'], { env: { ...process.env, DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none' }, encoding: 'utf8', stdio: 'pipe' });
  expect(run).toThrow(/only for trying the app on this computer/);
});
