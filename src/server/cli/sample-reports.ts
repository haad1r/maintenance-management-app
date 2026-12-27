import { and, eq, isNull, sql } from 'drizzle-orm';
import { setAssetStatus } from '../../shared/contracts/asset';
import { createDashboard } from '../../shared/contracts/dashboard';
import { scheduleInput } from '../../shared/contracts/export';
import { type Ctx, loadContext } from '../core/context';
import type { Db } from '../db/client';
import { assets, assetStatusEvents } from '../db/schema/assets';
import { users } from '../db/schema/auth';
import { dashboards } from '../db/schema/dashboards';
import { organizations } from '../db/schema/org';
import { emailOutbox } from '../db/schema/outbox';
import { changeAssetStatus } from '../modules/assets/service';
import { addDashboard } from '../modules/dashboards/service';
import { addSchedule } from '../modules/exports/schedules';
import { quiet } from './sample-library';

// Everything here is invented. No real person, company or building is described.

const HOUR = 3_600_000;

/** asset, days ago, hours offline, type, reason */
const DOWNTIMES: [asset: string, daysAgo: number, hours: number, type: 'planned' | 'unplanned', reason: string][] = [
  ['Elevator', 58, 20, 'unplanned', 'Electrical fault'],
  ['Elevator', 33, 6, 'planned', 'Scheduled service'],
  ['Elevator', 12, 31, 'unplanned', 'Worn part'],
  ['Walk-in Cooler', 41, 9, 'unplanned', 'Leak'],
  ['Walk-in Cooler', 2, 5, 'unplanned', 'Worn part'],
  ['Boiler', 47, 26, 'planned', 'Scheduled service'],
  ['Boiler', 19, 14, 'unplanned', 'Leak'],
  ['Backup Generator', 25, 4, 'planned', 'Scheduled service'],
  ['Sound System', 9, 3, 'unplanned', 'Electrical fault'],
  ['Rooftop Unit 2', 16, 8, 'planned', 'Scheduled service'],
];

/** What went out of order, a dashboard and an export on a schedule. Does nothing where there is a dashboard already. */
export async function addReportSamples(db: Db, now: Date): Promise<void> {
  if ((await db.$count(dashboards)) > 0) return;
  const [org] = await db.select().from(organizations);
  if (!org) return;
  await db.transaction(async (tx) => {
    const [last] = await tx.select({ id: sql<number>`coalesce(max(${emailOutbox.id}), 0)::int` }).from(emailOutbox);
    await fill(tx as Db, now, org.id);
    await quiet(tx as Db, now, last!.id);
  });
}

async function fill(db: Db, now: Date, orgId: string) {
  const as = async (name: string, hoursAgo: number): Promise<Ctx> => {
    const [person] = await db.select({ id: users.id }).from(users).where(eq(users.email, `${name}@example.com`));
    const ctx = person && (await loadContext({ db, clock: { now: () => new Date(now.getTime() - hoursAgo * HOUR) } }, person.id));
    if (!ctx) throw new Error(`The sample person ${name}@example.com is missing, so no new sample data was added.`);
    return ctx;
  };
  for (const name of new Set(DOWNTIMES.map(([asset]) => asset))) {
    const [asset] = await db.select().from(assets).where(and(eq(assets.organizationId, orgId), eq(assets.name, name), isNull(assets.deletedAt)));
    // A history that someone has written in since is left alone.
    if (!asset || (await db.$count(assetStatusEvents, eq(assetStatusEvents.assetId, asset.id))) !== 1) continue;
    for (const [, daysAgo, hours, downtimeType, reason] of DOWNTIMES.filter(([of]) => of === name)) {
      await changeAssetStatus(await as('jordan', daysAgo * 24), asset.id, setAssetStatus.parse({ status: 'offline', downtimeType, reason }));
      await changeAssetStatus(await as('jordan', daysAgo * 24 - hours), asset.id, setAssetStatus.parse({ status: 'online' }));
    }
  }

  const sam = await as('sam', 0);
  const range = { preset: 'last_3_months' };
  const filter: never[] = [];
  await addDashboard(sam, createDashboard.parse({
    title: 'Building at a Glance',
    shared: true,
    cards: [
      { title: 'Work created and completed', measures: ['created', 'completed'], by: 'time', show: 'line', range, filter },
      { title: 'On time or late', measures: ['on_time', 'late', 'overdue'], by: 'time', show: 'number', range, filter },
      { title: 'Costs by asset', measures: ['labour_cost', 'parts_cost', 'other_cost'], by: 'asset', show: 'bar', range, filter },
      { title: 'Hours by person', measures: ['hours_logged'], by: 'user', show: 'table', range, filter },
    ],
  }));
  await addSchedule(sam, scheduleInput.parse({ name: 'Last month’s work', settings: { kind: 'workorders', range: { preset: 'last_month' } }, every: 'month', monthDay: 1, time: '08:00', recipientIds: [sam.userId] }));
}
