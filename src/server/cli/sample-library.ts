import { and, eq, gt, isNull, like, lt, sql } from 'drizzle-orm';
import { createComment } from '../../shared/contracts/comment';
import { sendMessage, startConversation } from '../../shared/contracts/message';
import { createProcedure } from '../../shared/contracts/procedure';
import { guestComment, saveShare } from '../../shared/contracts/share';
import { createTemplate } from '../../shared/contracts/template';
import { createWorkOrder } from '../../shared/contracts/workorder';
import { addDays } from '../../shared/recurrence';
import { type Ctx, loadContext } from '../core/context';
import { EventBus } from '../core/events';
import type { Db } from '../db/client';
import { users } from '../db/schema/auth';
import { categories } from '../db/schema/categories';
import { locations } from '../db/schema/locations';
import { notifications } from '../db/schema/notifications';
import { organizations } from '../db/schema/org';
import { emailOutbox } from '../db/schema/outbox';
import { procedures } from '../db/schema/procedures';
import { vendors } from '../db/schema/vendors';
import { addComment } from '../modules/comments/service';
import { beginConversation, listConversations, markRead, postMessage } from '../modules/messages/service';
import { HOW_TO_CHOOSE } from '../modules/notifications/notify';
import { addProcedure } from '../modules/procedures/service';
import { addGuestComment, openShare } from '../modules/shares/public';
import { putShare } from '../modules/shares/service';
import { addTemplate } from '../modules/templates/service';
import { saveAnswer } from '../modules/workorders/procedure';
import { addWorkOrder, changeWorkOrderStatus } from '../modules/workorders/service';

// Everything here is invented. No real person, company or building is described.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Procedures, templates, conversations and work shared with a contractor. Does nothing where there is a procedure already. */
export async function addLibrarySamples(db: Db, now: Date): Promise<void> {
  if ((await db.$count(procedures)) > 0) return;
  const [org] = await db.select().from(organizations);
  if (!org) return;
  await db.transaction(async (tx) => {
    const [last] = await tx.select({ id: sql<number>`coalesce(max(${emailOutbox.id}), 0)::int` }).from(emailOutbox);
    await fill(tx as Db, now);
    await quiet(tx as Db, now, last!.id);
  });
}

/** Weeks of work in one go would bury the bell and the Email Log. */
export async function quiet(db: Db, now: Date, afterEmail: number): Promise<void> {
  await db.delete(emailOutbox).where(and(gt(emailOutbox.id, afterEmail), like(emailOutbox.text, `%${HOW_TO_CHOOSE}`)));
  await db.update(notifications).set({ readAt: now }).where(and(isNull(notifications.readAt), lt(notifications.createdAt, new Date(now.getTime() - 12 * HOUR))));
}

async function fill(db: Db, now: Date) {
  const today = now.toISOString().slice(0, 10);
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const as = async (name: string, ms = 0): Promise<Ctx> => {
    const [person] = await db.select({ id: users.id }).from(users).where(eq(users.email, `${name}@example.com`));
    const ctx = person && (await loadContext({ db, clock: { now: () => ago(ms) } }, person.id));
    if (!ctx) throw new Error(`The sample person ${name}@example.com is missing, so no new sample data was added.`);
    return ctx;
  };
  /** Left out when someone renamed or deleted it since. */
  const find = async (table: typeof locations | typeof categories | typeof vendors, name: string) =>
    (await db.select({ id: table.id }).from(table as typeof locations).where(and(eq(table.name, name), isNull(table.deletedAt))))[0]?.id ?? null;
  const some = (id: string | null) => (id ? [id] : []);
  const safety = some(await find(categories, 'Safety'));
  const inspection = some(await find(categories, 'Inspection'));
  const events = some(await find(categories, 'Event Setup'));
  const hall = await find(locations, 'Main Hall');
  const boilerRoom = await find(locations, 'Boiler Room');

  const passes = { pass: 5, flag: 3, fail: 0 };
  const safetyWalk = await addProcedure(await as('alex', 40 * DAY), createProcedure.parse({
    name: 'Monthly Safety Walk', description: 'Walk through the building once a month and note what needs attention.', categoryIds: safety, locationIds: some(await find(locations, 'Main Building')), scoring: true, goal: 80, publish: true,
    items: [
      { id: 'exits', type: 'section', label: 'Exits' },
      { id: 'clear', type: 'inspection', label: 'Every exit is clear and opens fully', required: true, scores: passes },
      { id: 'signs', type: 'inspection', label: 'Exit signs are lit', required: true, scores: passes },
      { id: 'equipment', type: 'section', label: 'Equipment' },
      { id: 'extinguishers', type: 'inspection', label: 'Fire extinguishers are in place and charged', required: true, scores: passes },
      { id: 'missing', type: 'text', label: 'Which ones are missing or empty?', required: true, showIf: { field: 'extinguishers', is: ['flag', 'fail'] } },
      { id: 'kit', type: 'yes_no', label: 'Was anything used from the first aid kit?' },
      { id: 'photo', type: 'files', label: 'Pictures of anything unusual' },
      { id: 'signed', type: 'signature', label: 'Signature', required: true },
    ],
  }));
  const boiler = await addProcedure(await as('jordan', 35 * DAY), createProcedure.parse({
    name: 'Boiler Check', categoryIds: inspection, locationIds: some(boilerRoom), publish: true,
    items: [
      { id: 'note', type: 'heading', label: 'Before you start, let the boiler run for ten minutes' },
      { id: 'pressure', type: 'number', label: 'Pressure (psi)', description: 'It should be between 12 and 20.', required: true },
      { id: 'water', type: 'number', label: 'Water temperature (°F)', required: true },
      { id: 'leak', type: 'yes_no', label: 'Is there any water on the floor?', required: true },
      { id: 'where', type: 'text', label: 'Where does it come from?', required: true, showIf: { field: 'leak', is: ['yes'] } },
      { id: 'next', type: 'date', label: 'Date on the service sticker' },
    ],
  }));
  const room = await addProcedure(await as('morgan', 30 * DAY), createProcedure.parse({
    name: 'Get a Room Ready', categoryIds: events, publish: true,
    items: [
      { id: 'layout', type: 'choice', label: 'Layout', options: [{ id: 'rows', label: 'Rows' }, { id: 'round', label: 'Round tables' }, { id: 'open', label: 'Open floor' }] },
      { id: 'list', type: 'checklist', label: 'Check each of these', required: true, options: [{ id: 'floor', label: 'Floor is clean' }, { id: 'lights', label: 'All lights work' }, { id: 'sound', label: 'Sound is tested' }, { id: 'trash', label: 'Bins are empty' }] },
      { id: 'ready', type: 'checkbox', label: 'The room is ready', required: true },
    ],
  }));
  await addProcedure(await as('sam', 4 * DAY), createProcedure.parse({ name: 'Kitchen Closing', items: [{ id: 'stove', type: 'checkbox', label: 'Stove and ovens are off' }, { id: 'cooler', type: 'number', label: 'Cooler temperature (°F)' }] }));

  const alex = await as('alex', 28 * DAY);
  const jordan = await as('jordan');
  const morgan = await as('morgan');
  const templates = [
    { name: 'Monthly safety walk', description: 'Take the keys to the storage rooms with you.', procedureId: safetyWalk.id, categoryIds: safety, workType: 'preventive', priority: 'high', estimatedMinutes: 60 },
    { name: 'Boiler check', procedureId: boiler.id, categoryIds: inspection, locationId: boilerRoom, assigneeIds: [jordan.userId], workType: 'preventive', priority: 'medium', estimatedMinutes: 30 },
    { name: 'Get a room ready', procedureId: room.id, categoryIds: events, workType: 'other', estimatedMinutes: 90, required: ['location'] },
    { name: 'Something is broken', description: 'Say what happened and add a picture.', workType: 'reactive', priority: 'medium' },
  ];
  const ids: string[] = [];
  for (const t of templates) ids.push((await addTemplate(alex, createTemplate.parse(t))).id);

  const walk = await addWorkOrder(await as('alex', 5 * DAY), createWorkOrder.parse({
    title: 'Monthly safety walk', description: templates[0]!.description, priority: 'high', workType: 'preventive', procedureId: safetyWalk.id, templateId: ids[0], categoryIds: safety, estimatedMinutes: 60, dueDate: addDays(today, 2), assigneeIds: [(await as('sam')).userId],
  }));
  const taylor = await as('taylor', 8 * HOUR);
  for (const [field, value] of [['clear', 'pass'], ['signs', 'flag']] as const) await saveAnswer(taylor, walk.id, field, value);
  await addComment(taylor, walk.id, createComment.parse({ body: 'I did the ground floor. The sign by the kitchen is dark.' }));

  const check = await addWorkOrder(await as('jordan', 6 * DAY), createWorkOrder.parse({ title: 'Boiler check', priority: 'medium', workType: 'preventive', procedureId: boiler.id, templateId: ids[1], locationId: boilerRoom, categoryIds: inspection, estimatedMinutes: 30, dueDate: addDays(today, -5), assigneeIds: [jordan.userId] }));
  const onTheDay = await as('jordan', 5 * DAY);
  for (const [field, value] of [['pressure', 15], ['water', 168], ['leak', 'no']] as const) await saveAnswer(onTheDay, check.id, field, value);
  await changeWorkOrderStatus(onTheDay, check.id, 'done');

  // A contractor follows the link, without an account.
  const repair = await addWorkOrder(await as('sam', 3 * DAY), createWorkOrder.parse({
    title: 'Repair the stage lights', description: 'Two of the six lights stay dark. The ladder is in the storage room.', priority: 'high', locationId: hall, vendorIds: some(await find(vendors, 'Bright Spark Electric')), dueDate: addDays(today, 3), assigneeIds: [jordan.userId],
  }));
  const { share } = await putShare(await as('sam', 3 * DAY), repair.id, saveShare.parse({ canUpdate: true, expiresOn: addDays(today, 30) }));
  await addComment(await as('sam', 3 * DAY), repair.id, createComment.parse({ body: 'The hall is free every morning this week.', shared: true }));
  const contractor = await openShare({ db, clock: { now: () => ago(5 * HOUR) }, events: new EventBus(), baseUrl: '' }, share.token);
  await addGuestComment(contractor, guestComment.parse({ name: 'Robin from Bright Spark', body: 'I can come tomorrow at nine. Please switch off breaker 14 before then.' }));

  // Opening the list is what makes the conversations that everyone has.
  const everyone = (await listConversations(await as('sam', 20 * DAY))).items;
  const all = everyone.find((c) => c.kind === 'all')!.id;
  const team = everyone.find((c) => c.kind === 'team')?.id;
  const say = async (conversationId: string, name: string, ms: number, body: string, parentId: string | null = null) => postMessage(await as(name, ms), conversationId, sendMessage.parse({ body, parentId }));
  await say(all, 'alex', 9 * DAY, 'Welcome, everyone. Ask here when something concerns us all.');
  const notice = await say(all, 'sam', 2 * DAY, 'The water will be off on Thursday from 8 to 10 in the morning.');
  await say(all, 'morgan', 2 * DAY - HOUR, 'Does that include the kitchen? We have a group coming at eleven.', notice.id);
  await say(all, 'sam', 2 * DAY - 2 * HOUR, 'Yes, the whole building. It will be back well before eleven.', notice.id);
  if (team) {
    await say(team, 'taylor', 30 * HOUR, 'The new air filters are in the storage room.');
    await say(team, 'jordan', 29 * HOUR, 'Thanks. I will change them tomorrow.');
  }
  const pair = await beginConversation(await as('sam', 26 * HOUR), startConversation.parse({ personIds: [jordan.userId] }));
  await say(pair.id, 'sam', 26 * HOUR, 'Could you let the electrician in tomorrow?');
  const dinner = await beginConversation(await as('alex', 25 * HOUR), startConversation.parse({ personIds: [(await as('sam')).userId, morgan.userId], name: 'Spring dinner' }));
  await say(dinner.id, 'alex', 25 * HOUR, 'We expect about 120 people.');
  const sam = await as('sam', 12 * HOUR);
  for (const id of [all, team, pair.id, dinner.id]) if (id) await markRead(sam, id);
  await say(pair.id, 'jordan', 2 * HOUR, 'Of course. I will be there at nine.');
  await say(dinner.id, 'morgan', HOUR, 'Then we need fifteen tables. I will bring them up today.');
}
