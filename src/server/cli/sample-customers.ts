import { and, eq, isNull, sql } from 'drizzle-orm';
import { createCustomer } from '../../shared/contracts/customer';
import { createQuote } from '../../shared/contracts/quote';
import { createWorkOrder } from '../../shared/contracts/workorder';
import { createRotation } from '../../shared/contracts/workload';
import { addDays } from '../../shared/recurrence';
import { type Ctx, inTx, loadContext } from '../core/context';
import { EventBus } from '../core/events';
import type { Db } from '../db/client';
import { users } from '../db/schema/auth';
import { customers } from '../db/schema/customers';
import { locations } from '../db/schema/locations';
import { organizations } from '../db/schema/org';
import { emailOutbox } from '../db/schema/outbox';
import { parts } from '../db/schema/parts';
import { addCustomer } from '../modules/customers/service';
import { openQuote } from '../modules/quotes/public';
import { addQuote, send, settle } from '../modules/quotes/service';
import { addRotation } from '../modules/rotations/service';
import { addWorkOrder, changeWorkOrderStatus } from '../modules/workorders/service';
import { quiet } from './sample-library';

// Everything here is invented. No real person, company or building is described.

const DAY = 86_400_000;

/** title, place, who, minutes, the day it begins and the day it is due; 0 is the Monday of this week, 7 the next */
const WORK: [title: string, place: string, who: string[], minutes: number, start: number | null, due: number][] = [
  ['Repaint the upper hallway', 'Upper Floor', ['jordan'], 960, 0, 3],
  ['Service the kitchen appliances', 'Kitchen', ['jordan'], 180, null, 2],
  ['Replace the library carpet', 'Library', ['taylor', 'casey'], 1200, 1, 4],
  ['Fix the squeaking hall doors', 'Main Hall', ['taylor'], 90, null, 0],
  ['Set up the weekend market', 'Parking Lot', ['morgan', 'casey'], 480, null, 5],
  ['Sort the event furniture', 'Storage Room', ['morgan'], 600, null, 2],
  ['Trim the hedges', 'Garden', ['casey'], 240, null, 3],
  ['Clear the gutters', 'Annex', ['jordan', 'taylor'], 360, null, 7],
  ['Oil the workshop machines', 'Workshop', ['taylor'], 120, null, 8],
  ['Check the playground fence', 'Playground', ['casey'], 90, null, 9],
  ['Deep clean the youth center', 'Youth Center', ['morgan'], 420, 9, 10],
];

/** Customers, quotes, rotations and work for this week and the next. Does nothing where there is a customer already. */
export async function addCustomerSamples(db: Db, now: Date): Promise<void> {
  if ((await db.$count(customers)) > 0) return;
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
  const monday = addDays(today, -((now.getUTCDay() + 6) % 7));
  const as = async (name: string, at: Date): Promise<Ctx> => {
    const [person] = await db.select({ id: users.id }).from(users).where(eq(users.email, `${name}@example.com`));
    const ctx = person && (await loadContext({ db, clock: { now: () => at } }, person.id));
    if (!ctx) throw new Error(`The sample person ${name}@example.com is missing, so no new sample data was added.`);
    return ctx;
  };
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  /** Left out when someone renamed or deleted it since. */
  const find = async (table: typeof locations | typeof parts, name: string) =>
    (await db.select({ id: table.id }).from(table as typeof locations).where(and(eq(table.organizationId, orgId), eq(table.name, name), isNull(table.deletedAt))))[0]?.id ?? null;

  const sam = await as('sam', ago(20));
  const acorns = await addCustomer(sam, createCustomer.parse({
    name: 'Little Acorns Preschool',
    notes: 'Open on weekdays from 8 to 3. Noisy work is best done after that.',
    contacts: [{ name: 'Dana Reed', role: 'Manager', email: 'dana@example.com', phone: '555-0140' }, { name: 'Front Desk', role: 'Keys', email: 'acorns@example.com', phone: '555-0141' }],
    newLocation: true,
  }));
  const suite = await find(locations, 'Guest Suite');
  const club = await addCustomer(sam, createCustomer.parse({
    name: 'Lakeside Chess Club',
    notes: 'Rents the guest suite on two evenings a week.',
    contacts: [{ name: 'Quinn Marsh', role: 'Treasurer', email: 'quinn@example.com', phone: '555-0142' }],
    ...(suite ? { locationIds: [suite] } : { newLocation: true }),
  }));

  const hours = (description: string, quantity: number, unitCents = 6500) => ({ kind: 'labour', description, quantity, unitCents });
  const terms = 'To be paid within 30 days.';
  const lamp = await find(parts, 'LED lamp');
  const detector = await find(parts, 'Smoke detector');

  await addQuote(await as('jordan', ago(1)), createQuote.parse({
    title: 'Shelves for the chess sets', customerId: club.id, terms, notes: 'Ask whether the wall may be drilled.',
    lines: [hours('Build and fit the shelves', 3), { kind: 'other', description: 'Wood and brackets', quantity: 1, unitCents: 8400 }],
  }));

  const lights = await addQuote(await as('sam', ago(4)), createQuote.parse({
    title: 'New lights in the playroom', customerId: acorns.id, terms, taxPercent: 8, validUntil: addDays(today, 30),
    lines: [hours('Take down the old lights and fit the new', 4), { kind: 'part', partId: lamp, description: 'LED lamp', quantity: 12, unitCents: 650 }],
  }));
  await send(await as('sam', ago(3)), lights.id, { version: lights.version, emails: [] });

  const alarms = await addQuote(await as('sam', ago(10)), createQuote.parse({
    title: 'Smoke detectors in every room', customerId: acorns.id, terms, taxPercent: 8, validUntil: addDays(today, 20),
    lines: [hours('Fit and test', 2.5), { kind: 'part', partId: detector, description: 'Smoke detector', quantity: 4, unitCents: 3900 }],
  }));
  const sent = await send(await as('sam', ago(9)), alarms.id, { version: alarms.version, emails: [] });
  // The customer answers through the link, without an account.
  const { ctx } = await openQuote({ db, clock: { now: () => ago(6) }, events: new EventBus(), baseUrl: '' }, sent.token!);
  await inTx({ ...ctx, guest: 'Dana Reed' }, (tx) => settle(tx, sent.id, sent.version, { status: 'approved', reason: '', signedName: 'Dana Reed', customerOrderNumber: 'LA-204' }));

  const ids = async (names: string[]) => Promise.all(names.map(async (n) => (await as(n, now)).userId));
  await addRotation(sam, createRotation.parse({ name: 'Four long days', startDate: monday, minutes: [600, 600, 600, 600, 0, 0, 0], memberIds: await ids(['jordan']) }));
  await addRotation(sam, createRotation.parse({ name: 'Wednesday to Sunday', startDate: monday, minutes: [0, 0, 480, 480, 480, 480, 480], memberIds: await ids(['casey']) }));

  const planned = new Date(Math.min(Date.parse(`${monday}T13:00:00Z`) - 4 * DAY, now.getTime()));
  for (const [title, place, who, estimatedMinutes, start, due] of WORK) {
    const dueDate = addDays(monday, due);
    const { id } = await addWorkOrder(await as('sam', planned), createWorkOrder.parse({
      title, estimatedMinutes, dueDate, startDate: start === null ? null : addDays(monday, start), locationId: await find(locations, place), assigneeIds: await ids(who), priority: estimatedMinutes > 400 ? 'medium' : 'low',
    }));
    // What was planned for earlier this week is finished, also when the app is first opened on a Friday.
    if (dueDate < today) for (const [status, hour] of [['in_progress', 14], ['done', 17]] as const) await changeWorkOrderStatus(await as(who[0]!, new Date(`${dueDate}T${hour}:00:00Z`)), id, status);
    else if (start !== null && addDays(monday, start) < today) await changeWorkOrderStatus(await as(who[0]!, new Date(`${addDays(monday, start)}T14:00:00Z`)), id, 'in_progress');
  }
}
