import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { addOtherCost, addPartUse, addTime } from '../../shared/contracts/cost';
import { createPart } from '../../shared/contracts/part';
import { createPurchaseOrder, receiveItems } from '../../shared/contracts/purchaseorder';
import { updateWorkOrder } from '../../shared/contracts/workorder';
import { addDays } from '../../shared/recurrence';
import { type Ctx, loadContext } from '../core/context';
import type { Db } from '../db/client';
import { assets } from '../db/schema/assets';
import { users } from '../db/schema/auth';
import { locations } from '../db/schema/locations';
import { memberships, organizations } from '../db/schema/org';
import { emailOutbox } from '../db/schema/outbox';
import { parts } from '../db/schema/parts';
import { vendors } from '../db/schema/vendors';
import { workorders } from '../db/schema/workorders';
import { addPart } from '../modules/parts/service';
import { addOrder, approveOrder, completeOrder, receiveOrder, rejectOrder } from '../modules/purchaseorders/service';
import { addOther, addPartsUsed, logTime } from '../modules/workorders/costs';
import { changeWorkOrder } from '../modules/workorders/service';
import { quiet } from './sample-library';

// Everything here is invented. No real person, company or building is described.

const DAY = 86_400_000;

/** name, type, cents, vendor, asset, then where with how many, the minimum and the maximum */
const PARTS: [name: string, type: string, cents: number, vendor: string, asset: string | null, stock: [where: string, area: string, quantity: number, minimum: number | null, maximum: number | null][]][] = [
  ['Air filter 20 × 25', 'Filter', 1450, 'Northwind Heating & Cooling', 'Rooftop Unit 2', [['Storage Room', 'Shelf A1', 14, 6, 24]]],
  ['Pump seal', 'Seal', 3295, 'Northwind Heating & Cooling', 'Circulation Pump', [['Boiler Room', 'Cabinet', 2, 1, 4]]],
  ['LED lamp', 'Electrical', 389, 'Bright Spark Electric', null, [['Storage Room', 'Shelf B2', 30, 12, 48], ['Storage Shed', '', 6, null, null]]],
  ['Circuit breaker 20 A', 'Electrical', 1875, 'Bright Spark Electric', 'Main Electrical Panel', [['Electrical Room', 'Cabinet', 3, 2, 6]]],
  ['Dishwasher door seal', 'Seal', 6450, 'Copper Kettle Appliance Repair', 'Dishwasher', [['Storage Room', 'Shelf C1', 0, 1, 2]]],
  ['Tap washer set', 'Plumbing', 525, 'Blue Heron Plumbing', null, [['Storage Room', 'Shelf B1', 9, 4, 12]]],
  ['AA battery', 'Consumable', 65, 'Clearview Cleaning Supply', 'Wireless Microphones', [['Office', 'Drawer', 18, 24, 96]]],
  ['Paper towels, box', 'Consumable', 2899, 'Clearview Cleaning Supply', null, [['Storage Room', 'Floor', 5, 3, 12]]],
  ['Smoke detector', 'Safety', 2450, 'Safe Harbor Fire Protection', 'Fire Alarm Panel', [['Storage Room', 'Shelf A2', 4, 2, 8]]],
  ['Mower blade', 'Grounds', 2199, 'Evergreen Landscaping', 'Riding Mower', [['Storage Shed', 'Wall', 1, null, null]]],
];
/** For one hour of work. */
const RATES: [name: string, cents: number][] = [['jordan', 3200], ['taylor', 2800], ['morgan', 2600], ['casey', 2400]];

/** Parts, what work cost, and purchase orders. Does nothing where there is a part already. */
export async function addStockSamples(db: Db, now: Date): Promise<void> {
  if ((await db.$count(parts)) > 0) return;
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
  await db.update(organizations).set({ purchaseOrdersEnabled: true, approvalRules: [{ minCents: 0, maxCents: 5000, approve: 'automatic' }], version: sql`${organizations.version} + 1` }).where(eq(organizations.id, orgId));
  const as = async (name: string, daysAgo: number): Promise<Ctx> => {
    const [person] = await db.select({ id: users.id }).from(users).where(eq(users.email, `${name}@example.com`));
    const ctx = person && (await loadContext({ db, clock: { now: () => new Date(now.getTime() - daysAgo * DAY) } }, person.id));
    if (!ctx) throw new Error(`The sample person ${name}@example.com is missing, so no new sample data was added.`);
    return ctx;
  };
  /** Left out when someone renamed or deleted it since. */
  const find = async (table: typeof locations | typeof vendors | typeof assets, name: string) =>
    (await db.select({ id: table.id }).from(table as typeof locations).where(and(eq(table.organizationId, orgId), eq(table.name, name), isNull(table.deletedAt))))[0]?.id ?? null;
  const some = (id: string | null) => (id ? [id] : []);
  for (const [name, cents] of RATES) await db.update(memberships).set({ hourlyRateCents: cents }).where(eq(memberships.id, (await as(name, 0)).membershipId));

  const jordan = await as('jordan', 60);
  const made = new Map<string, string>();
  for (const [i, [name, type, cents, vendor, asset, stock]] of PARTS.entries()) {
    const places = [];
    for (const [where, area, quantity, minimum, maximum] of stock) {
      const locationId = await find(locations, where);
      if (locationId) places.push({ locationId, area, quantity, minimum, maximum });
    }
    const { id } = await addPart(jordan, createPart.parse({ name, types: [type], code: `PART-${String(i + 1).padStart(3, '0')}`, unitCostCents: cents, leadTimeDays: 3 + (i % 5), vendorIds: some(await find(vendors, vendor)), assetIds: asset ? some(await find(assets, asset)) : [], stock: places }));
    made.set(name, id);
  }

  const storage = await find(locations, 'Storage Room');
  const work = async (title: string, status: 'done' | 'open') =>
    (await db.select({ id: workorders.id }).from(workorders).where(and(eq(workorders.organizationId, orgId), eq(workorders.title, title), eq(workorders.status, status), isNull(workorders.deletedAt))).orderBy(asc(workorders.number)).limit(1))[0]?.id;
  const finished: [title: string, who: string, minutes: number, part: string, quantity: number][] = [
    ['Change air filters', 'jordan', 75, 'Air filter 20 × 25', 4],
    ['Replace hallway light bulbs', 'taylor', 45, 'LED lamp', 6],
    ['Fix dripping tap', 'jordan', 30, 'Tap washer set', 1],
  ];
  for (const [title, who, minutes, part, quantity] of finished) {
    const id = await work(title, 'done');
    if (!id) continue;
    const ctx = await as(who, 20);
    await logTime(ctx, id, addTime.parse({ minutes }));
    if (storage) await addPartsUsed(ctx, id, addPartUse.parse({ partId: made.get(part), locationId: storage, quantity }));
  }
  const elevator = await work('Elevator stops between floors', 'done');
  if (elevator) {
    await logTime(await as('jordan', 18), elevator, addTime.parse({ minutes: 60, note: 'Let the technician in and stayed with them.' }));
    await addOther(await as('alex', 18), elevator, addOtherCost.parse({ description: 'Service visit', amountCents: 28_500, vendorId: await find(vendors, 'Level Best Elevators') }));
  }
  // Work that waits for its parts.
  const lights = await work('Repair the stage lights', 'open');
  if (lights) {
    const { version } = (await db.select().from(workorders).where(eq(workorders.id, lights)))[0]!;
    await changeWorkOrder(await as('sam', 1), lights, updateWorkOrder.parse({ version, parts: [{ partId: made.get('LED lamp'), locationId: storage, quantity: 2 }, { partId: made.get('Circuit breaker 20 A'), quantity: 1 }] }));
  }

  const order = async (who: string, daysAgo: number, vendor: string, input: object) => addOrder(await as(who, daysAgo), createPurchaseOrder.parse({ vendorId: await find(vendors, vendor), shipTo: '100 Example Street\nBack door', ...input }));
  const line = (part: string, quantity: number) => ({ partId: made.get(part), quantity });
  const filters = await order('jordan', 16, 'Northwind Heating & Cooling', { title: 'Filters for the autumn', lines: [line('Air filter 20 × 25', 12)], taxCents: 1392 });
  await approveOrder(await as('alex', 15), filters.id, filters.version);
  if (storage) {
    await receiveOrder(await as('jordan', 9), filters.id, receiveItems.parse({ key: crypto.randomUUID(), lines: [{ id: filters.lines[0]!.id, quantity: 12, locationId: storage }] }));
    await completeOrder(await as('alex', 8), filters.id);
  }
  const supplies = await order('morgan', 7, 'Clearview Cleaning Supply', { title: 'Cleaning supplies', lines: [line('Paper towels, box', 6), { description: 'Floor cleaner, 5 liters', quantity: 4, unitCostCents: 1899 }], extras: [{ description: 'Delivery', amountCents: 1200 }], dueDate: addDays(today, 2) });
  await approveOrder(await as('sam', 6), supplies.id, supplies.version);
  if (storage) await receiveOrder(await as('morgan', 2), supplies.id, receiveItems.parse({ key: crypto.randomUUID(), lines: [{ id: supplies.lines[0]!.id, quantity: 4, locationId: storage }] }));
  const ladder = await order('casey', 12, 'Evergreen Landscaping', { title: 'New leaf blower', lines: [{ description: 'Leaf blower', quantity: 1, unitCostCents: 32_900 }] });
  await rejectOrder(await as('alex', 11), ladder.id, ladder.version, 'Let us repair the old one first.');
  await order('taylor', 3, 'Clearview Cleaning Supply', { title: 'Batteries', lines: [line('AA battery', 60)] });
  await order('jordan', 1, 'Copper Kettle Appliance Repair', { title: 'Seal for the dishwasher', lines: [line('Dishwasher door seal', 2)], notes: 'The dishwasher is off until this arrives.', dueDate: addDays(today, 4) });
}
