import { and, eq } from 'drizzle-orm';
import { createPortal, publicRequest } from '../../shared/contracts/portal';
import { createRequest } from '../../shared/contracts/request';
import { createWorkOrder } from '../../shared/contracts/workorder';
import { addDays, type Recurrence } from '../../shared/recurrence';
import { type Ctx, loadContext } from '../core/context';
import { EventBus } from '../core/events';
import type { Db } from '../db/client';
import { users } from '../db/schema/auth';
import { locations } from '../db/schema/locations';
import { organizations } from '../db/schema/org';
import { portals } from '../db/schema/portals';
import { addPortal } from '../modules/portals/service';
import { openPortal, submitRequest } from '../modules/portals/public';
import { addRequest, declineRequest } from '../modules/requests/service';
import { addWorkOrder, changeWorkOrderStatus } from '../modules/workorders/service';

// Everything here is invented. No real person, company or building is described.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Repeating work, a job with smaller jobs inside it, requests and a portal. Does nothing where there is a portal already. */
export async function addRequestSamples(db: Db, now: Date): Promise<void> {
  if ((await db.$count(portals)) > 0) return;
  const [org] = await db.select().from(organizations);
  if (!org) return;
  await db.transaction(async (tx) => fill(tx as Db, now, org.id));
}

async function fill(db: Db, now: Date, orgId: string) {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const as = async (email: string, at: Date): Promise<Ctx> => {
    const [person] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    const ctx = person && (await loadContext({ db, clock: { now: () => at } }, person.id));
    if (!ctx) throw new Error(`The sample person ${email} is missing, so no new sample data was added.`);
    return ctx;
  };
  /** Left out when someone has renamed or deleted it since. */
  const place = async (name: string) =>
    (await db.select({ id: locations.id, deletedAt: locations.deletedAt }).from(locations).where(and(eq(locations.organizationId, orgId), eq(locations.name, name)))).find((l) => !l.deletedAt)?.id ?? null;
  const today = now.toISOString().slice(0, 10);

  const repeating: [title: string, where: string, rule: (due: string) => Recurrence, lead: number][] = [
    ['Walk around the building and check doors', 'Main Building', () => ({ kind: 'daily', every: 2 }), 1],
    ['Water the garden', 'Garden', () => ({ kind: 'weekly', every: 1, weekdays: [1, 4] }), 2],
    ['Check fire extinguishers', 'Ground Floor', (due) => ({ kind: 'monthly_date', every: 1, day: Number(due.slice(8)) }), 5],
  ];
  for (const [title, where, rule, lead] of repeating) {
    const due = addDays(today, -lead);
    const jordan = await as('jordan@example.com', ago((lead + 3) * DAY));
    const wo = await addWorkOrder(jordan, createWorkOrder.parse({ title, locationId: await place(where), priority: 'medium', workType: 'preventive', dueDate: due, recurrence: rule(due), assigneeIds: [jordan.userId] }));
    // Finishing it makes the next one.
    await changeWorkOrderStatus(await as('jordan@example.com', ago(lead * DAY)), wo.id, 'done');
  }

  const alex = await as('alex@example.com', ago(2 * DAY));
  const morgan = await as('morgan@example.com', ago(DAY));
  const hall = await place('Main Hall');
  const dinner = await addWorkOrder(alex, createWorkOrder.parse({
    title: 'Get the hall ready for the spring dinner', description: 'Everything should be in place by noon.', locationId: hall, priority: 'high', workType: 'other', dueDate: addDays(today, 4), assigneeIds: [morgan.userId],
  }));
  const parts = [];
  for (const title of ['Set up tables and chairs', 'Test the microphones', 'Put out signs for parking']) parts.push(await addWorkOrder(alex, createWorkOrder.parse({ title, parentId: dinner.id })));
  await changeWorkOrderStatus(morgan, parts[0]!.id, 'done');

  const ask = async (email: string, hoursAgo: number, input: object) => addRequest(await as(email, ago(hoursAgo * HOUR)), createRequest.parse(input));
  const gold = await ask('jamie@example.com', 70, { title: 'Paint the front doors gold', locationId: await place('Lobby') });
  await declineRequest(await as('alex@example.com', ago(60 * HOUR)), gold.id, 'The doors are being replaced this summer.');
  const draft = await ask('riley@example.com', 50, { title: 'Cold draft near the windows', description: 'It is hard to sit there in the morning.', locationId: await place('Library'), priority: 'medium' });
  const jordan = await as('jordan@example.com', ago(45 * HOUR));
  const made = await addWorkOrder(jordan, createWorkOrder.parse({ title: draft.title, description: draft.description, locationId: draft.location?.id ?? null, priority: 'medium', requestId: draft.id, assigneeIds: [jordan.userId] }));
  await changeWorkOrderStatus(await as('jordan@example.com', ago(20 * HOUR)), made.id, 'in_progress');
  await ask('riley@example.com', 6, { title: 'Projector will not turn on', description: 'The light blinks red three times.', locationId: await place('Meeting Room'), priority: 'high' });

  const shown = { shown: true, required: false };
  const portal = await addPortal(await as('alex@example.com', ago(10 * DAY)), createPortal.parse({
    name: 'Building Requests', welcome: 'Saw something broken? Tell us here.', supportContact: 'office@example.com',
    fields: { location: shown, asset: { shown: false, required: false }, description: shown, contact: { shown: true, required: true }, pictures: shown, files: { shown: false, required: false } },
  }));
  const visit = (hoursAgo: number) => openPortal({ db, clock: { now: () => ago(hoursAgo * HOUR) }, events: new EventBus(), baseUrl: '' }, portal.token);
  await submitRequest(await visit(26), publicRequest.parse({ title: 'Water on the floor by the sink', locationId: await place('Restroom A'), contact: 'Pat Reed, 555-0142' }));
  await submitRequest(await visit(3), publicRequest.parse({ title: 'Parking lot light is out', description: 'The one closest to the street.', locationId: await place('Parking Lot'), contact: 'visitor@example.com', wantsUpdates: true }));
}
