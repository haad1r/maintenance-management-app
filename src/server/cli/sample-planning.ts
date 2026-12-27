import { and, eq, isNull, sql } from 'drizzle-orm';
import { createAutomation } from '../../shared/contracts/automation';
import { addReading, createMeter } from '../../shared/contracts/meter';
import { createPlan } from '../../shared/contracts/plan';
import { addDays } from '../../shared/recurrence';
import { type Ctx, loadContext } from '../core/context';
import type { Db } from '../db/client';
import { assets } from '../db/schema/assets';
import { users } from '../db/schema/auth';
import { categories } from '../db/schema/categories';
import { locations } from '../db/schema/locations';
import { meters } from '../db/schema/meters';
import { organizations } from '../db/schema/org';
import { emailOutbox } from '../db/schema/outbox';
import { addAutomation } from '../modules/automations/service';
import { enterReading } from '../modules/meters/readings';
import { addMeter } from '../modules/meters/service';
import { addPlan } from '../modules/plans/service';
import { quiet } from './sample-library';

// Everything here is invented. No real person, company or building is described.

const DAY = 86_400_000;

/** How many days ago, and what the meter showed. */
const HOURS = [[63, 318.5], [56, 326], [49, 337.5], [42, 345], [35, 352.5], [28, 364], [21, 375], [14, 388], [7, 395.5], [1, 402]] as const;
const COOLER = [[13, 37.5], [12, 37], [11, 38], [10, 37.5], [9, 38.5], [8, 38], [7, 37], [6, 37.5], [5, 38.5], [4, 39], [3, 40.5], [2, 46], [1, 39.5], [0, 38]] as const;
const WATER = [[65, 18_240], [58, 19_105], [51, 20_010], [44, 20_870], [37, 21_940], [30, 22_815], [23, 23_700], [16, 24_590], [9, 25_480]] as const;

/** Meters with readings, automations and maintenance plans. Does nothing where there is a meter already. */
export async function addPlanningSamples(db: Db, now: Date): Promise<void> {
  if ((await db.$count(meters)) > 0) return;
  const [org] = await db.select().from(organizations);
  if (!org) return;
  await db.transaction(async (tx) => {
    const [last] = await tx.select({ id: sql<number>`coalesce(max(${emailOutbox.id}), 0)::int` }).from(emailOutbox);
    await fill(tx as Db, now, org.id);
    await quiet(tx as Db, now, last!.id);
  });
}

async function fill(db: Db, now: Date, orgId: string) {
  const today = now.toISOString().slice(0, 10);
  const as = async (name: string, daysAgo: number): Promise<Ctx> => {
    const [person] = await db.select({ id: users.id }).from(users).where(eq(users.email, `${name}@example.com`));
    const ctx = person && (await loadContext({ db, clock: { now: () => new Date(now.getTime() - daysAgo * DAY) } }, person.id));
    if (!ctx) throw new Error(`The sample person ${name}@example.com is missing, so no new sample data was added.`);
    return ctx;
  };
  /** Left out when someone renamed or deleted it since. */
  const find = async (table: typeof locations | typeof assets | typeof categories, name: string) =>
    (await db.select({ id: table.id }).from(table as typeof locations).where(and(eq(table.organizationId, orgId), eq(table.name, name), isNull(table.deletedAt))))[0]?.id ?? null;
  const some = (id: string | null) => (id ? [id] : []);
  const read = async (who: string, meterId: string, readings: readonly (readonly [number, number])[]) => {
    for (const [daysAgo, value] of readings) await enterReading(await as(who, daysAgo), meterId, addReading.parse({ value }));
  };

  const sam = await as('sam', 70);
  const jordan = await as('jordan', 70);
  const generator = await find(assets, 'Backup Generator');
  const cooler = await find(assets, 'Walk-in Cooler');
  const heating = some(await find(categories, 'Heating and Cooling'));
  const inspection = some(await find(categories, 'Inspection'));

  const hours = await addMeter(jordan, createMeter.parse({ name: 'Generator Run Hours', unit: 'hours', assetId: generator, frequency: { every: 1, unit: 'week' } }));
  const warmth = await addMeter(jordan, createMeter.parse({ name: 'Cooler Temperature', unit: '°F', assetId: cooler, frequency: { every: 1, unit: 'day' }, description: 'Read it from the display beside the door.' }));
  const water = await addMeter(jordan, createMeter.parse({ name: 'Water Meter', unit: 'gallons', locationId: await find(locations, 'Boiler Room'), frequency: { every: 1, unit: 'week' } }));

  await addAutomation(sam, createAutomation.parse({
    name: 'Cooler is too warm',
    description: 'Food spoils when the cooler stays above 41 °F.',
    triggers: [{ meterId: warmth.id, when: 'above', value: 41 }],
    actions: [
      { kind: 'create_workorder', title: 'Check the walk-in cooler', description: 'See whether the door closes and the fan turns.', priority: 'high', assigneeIds: [jordan.userId], dueInDays: 1 },
      { kind: 'notify', userIds: [sam.userId], message: 'The walk-in cooler is above 41 °F.' },
    ],
    throttleHours: 24,
  }));
  await addAutomation(sam, createAutomation.parse({
    name: 'Generator ran for long',
    enabled: false,
    triggers: [{ meterId: hours.id, when: 'above', value: 1000 }],
    conditions: [{ kind: 'hours', weekdays: [1, 2, 3, 4, 5], from: '08:00', to: '17:00' }],
    actions: [{ kind: 'create_request', title: 'Plan a replacement for the generator' }],
  }));

  if (generator) {
    await addPlan(sam, createPlan.parse({
      name: 'Generator service',
      startDate: addDays(today, -70),
      targets: [{ id: crypto.randomUUID(), assetId: generator, meterId: hours.id, startReading: 300 }],
      intervals: [{ id: crypto.randomUUID(), title: 'Oil and filter', description: 'Change the oil and the oil filter.', time: { every: 6, unit: 'month' }, usage: 100 }],
      assigneeIds: [jordan.userId], priority: 'medium', estimatedMinutes: 90, categoryIds: inspection,
    }));
  }
  await read('jordan', hours.id, HOURS);
  await read('casey', warmth.id, COOLER);
  await read('taylor', water.id, WATER);

  const units = [await find(assets, 'Rooftop Unit 1'), await find(assets, 'Rooftop Unit 2')].flatMap(some);
  if (units.length) {
    await addPlan(await as('sam', 0), createPlan.parse({
      name: 'Rooftop unit care',
      description: 'Switch the unit off at the panel first.',
      // The third month comes round within two weeks.
      startDate: addDays(today, -80),
      horizonDays: 30,
      startDaysBefore: 3,
      targets: units.map((assetId) => ({ id: crypto.randomUUID(), assetId })),
      intervals: [
        { id: crypto.randomUUID(), title: 'Monthly', description: 'Look at the filters and listen for noise.', time: { every: 1, unit: 'month' } },
        { id: crypto.randomUUID(), title: 'Quarterly', description: 'Change the filters and clear the drain.', time: { every: 3, unit: 'month' } },
        { id: crypto.randomUUID(), title: 'Yearly', description: 'Wash the coils and check the belts.', time: { every: 1, unit: 'year' } },
      ],
      assigneeIds: [jordan.userId], estimatedMinutes: 60, categoryIds: heating,
    }));
  }
}
