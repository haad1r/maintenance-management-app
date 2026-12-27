import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { Priority, WorkOrderStatus, WorkType } from '../../../shared/contracts/workorder';
import type { Ctx } from '../../core/context';
import { assets } from '../../db/schema/assets';
import { workorderCounters, workorders } from '../../db/schema/workorders';
import { Finder, type Node } from './finder';
import { Mentioned, People, Places, settled } from './names';
import { entryOf, linksOf, saveEntries, type Entry } from './save';
import type { Line, Sheet } from './sheet';
import { minutesOf, plain } from './values';

type Row = typeof workorders.$inferSelect;

const STATUSES: Record<string, WorkOrderStatus> = {
  open: 'open', 'on hold': 'on_hold', 'in progress': 'in_progress', done: 'done', completed: 'done', complete: 'done', closed: 'done', cancelled: 'done', canceled: 'done', skipped: 'done',
};
const NOT_DONE = ['cancelled', 'canceled', 'skipped'];
const PRIORITIES: Record<string, Priority> = { none: 'none', low: 'low', medium: 'medium', high: 'high' };
const WORK_TYPES: Record<string, WorkType> = { reactive: 'reactive', corrective: 'reactive', preventive: 'preventive', preventative: 'preventive', planned: 'preventive', other: 'other' };
/** Leaves room to go on counting. */
const HIGHEST = 1_000_000_000;

const numberOf = (text: string): number | null => {
  const digits = /^(?:wo)?[\s#-]*(\d{1,10})$/i.exec(text)?.[1];
  return digits && Number(digits) > 0 && Number(digits) <= HIGHEST ? Number(digits) : null;
};

interface Thing extends Node {
  parentId: string | null;
  locationId: string | null;
  customerId: string | null;
}

/** A date with its time. Midnight is how other systems write a date without one. */
function day(line: Line, key: 'startDate' | 'dueDate', hadDate: string | null | undefined): { date?: string; time?: string | null } {
  const m = line.moment(key);
  if (!m) return {};
  const time = m.time === '00:00' ? null : m.time;
  return { date: m.date, ...(time === null && hadDate === m.date ? {} : { time }) };
}

export async function readWorkOrders(tx: Ctx, sheet: Sheet): Promise<() => Promise<string[]>> {
  const records = await tx.db.select().from(workorders).where(eq(workorders.organizationId, tx.orgId));
  const byId = new Map(records.flatMap((r) => (r.externalId ? [[r.externalId, r] as const] : [])));
  const byNumber = new Map(records.map((r) => [r.number, r]));
  const places = await Places.load(tx);
  const people = await People.load(tx);
  const teams = await Mentioned.load(tx, 'team');
  const categories = await Mentioned.load(tx, 'category');
  const linked = await linksOf(tx, 'workorder');
  const things = new Map<string, Thing>((await tx.db.select().from(assets).where(eq(assets.organizationId, tx.orgId))).map(({ id, name, externalId, parentId, locationId, customerId, deletedAt }) => [id, { id, name, externalId, parentId, locationId, customerId, deleted: deletedAt !== null }]));
  const assetsHere = new Finder<Thing>(things.values(), (a) => things.get(a.parentId ?? ''));

  const numbers = new Map<string, Line>();
  const alike = new Map<string, number>();
  /** Without a number, what the row says is what it is known by when the file comes again. */
  const idOf = (line: Line, number: number | undefined): string => {
    if (number) return String(number);
    const said = JSON.stringify(['title', 'createdAt', 'dueDate', 'location', 'asset'].map((k) => plain(line.get(k) ?? '')));
    const nth = (alike.get(said) ?? 0) + 1;
    alike.set(said, nth);
    return `row ${createHash('sha256').update(said).digest('hex').slice(0, 32)} ${nth}`;
  };

  /** What the row says about being done. `before` is what is here. */
  const progress = (line: Line, before: Row | null, createdAt: Date | undefined): Partial<Row> => {
    const said = line.choice('status', STATUSES);
    if (said && NOT_DONE.includes(plain(line.get('status')!))) line.warn(`“${line.get('status')}” is not a status here, so it becomes Done.`);
    const finished = line.moment('completedAt')?.instant;
    const by = people.read(line, 'completedBy')?.[0];
    let status = said ?? (before ? before.status : finished ? 'done' : 'open');
    if (before && status !== before.status) {
      if (before.recurrence || before.planId) {
        line.warn('This work order repeats here, so its status stays as it is. Change it in the work order itself.');
        status = before.status;
      } else if (before.status === 'done') line.warn('This work order is done here, and opens again.');
    }
    if (status !== 'done') return { status, completedAt: null, completedBy: null };
    if (finished) return { status, completedAt: finished, ...(by ? { completedBy: by } : {}) };
    if (before?.completedAt) return { status, ...(by ? { completedBy: by } : {}) };
    line.warn(`It is not said when this was done, so ${createdAt ? 'the day it was made' : 'today'} is used.`);
    return { status, completedAt: createdAt ?? tx.now(), ...(by ? { completedBy: by } : {}) };
  };

  const entries: Entry[] = [];
  const waiting: { number?: number }[] = [];
  let highest = records.reduce((most, r) => Math.max(most, r.number), 0);
  for (const line of sheet.lines) {
    const number = line.number('number', numberOf, 'a whole number');
    const title = line.required('title', 250);
    const externalId = idOf(line, number);
    const twin = numbers.get(externalId);
    if (twin) {
      line.problem(`Line ${twin.at} has the same number.`);
      continue;
    }
    numbers.set(externalId, line);
    const before = byId.get(externalId) ?? null;
    if (before?.deletedAt) {
      line.warn(`Work order ${before.number} was deleted here, so it is left out.`);
      continue;
    }
    const other = number && !before ? byNumber.get(number) : undefined;
    if (other) {
      line.problem(`Number ${number} is already used here by another work order, “${other.title}”.`);
      continue;
    }
    if (number) highest = Math.max(highest, number);

    const createdAt = line.moment('createdAt')?.instant;
    const done = progress(line, before, createdAt);
    const past = done.status === 'done';
    const location = places.read(line, past);
    const asset = settled(line, 'asset', line.get('asset'), (t) => assetsHere.find(t, location ? { prefer: (a) => a.locationId === location.id } : {}), past);
    const start = day(line, 'startDate', before?.startDate);
    const due = day(line, 'dueDate', before?.dueDate);
    const createdBy = people.read(line, 'createdBy')?.[0];
    const type = line.get('workType');
    const workType = type ? WORK_TYPES[plain(type)] : undefined;
    if (type && !workType) line.warn(`There is no work type “${type}” here, so it becomes Other.`);
    const values = {
      title, externalId, ...done,
      description: line.text('description', 10_000),
      priority: line.choice('priority', PRIORITIES),
      workType: type ? (workType ?? 'other') : undefined,
      locationId: location?.id, assetId: asset?.id,
      estimatedMinutes: line.number('estimate', (t) => { const n = minutesOf(t); return n !== null && n <= 1_000_000 ? n : null; }, 'a time such as 1h 30m'),
      startDate: start.date, startTime: start.time, dueDate: due.date, dueTime: due.time,
      createdAt, createdBy: createdBy ?? (before ? undefined : null),
      ...(before ? {} : { number, customerId: asset?.customerId ?? location?.customerId ?? null }),
    };
    if (!before && !number) waiting.push(values);
    const id = before?.id ?? crypto.randomUUID();
    entries.push(entryOf(id, before, values, {
      names: { locationId: places.name, assetId: (a) => things.get(a)?.name ?? '', createdBy: people.name, completedBy: people.name },
      links: [
        { toType: 'person', field: 'assigneeIds', ids: people.read(line, 'assignees', past), had: linked(id, 'person'), name: people.name },
        { toType: 'team', field: 'teamIds', ids: teams.read(line, 'teams'), had: linked(id, 'team'), name: teams.name },
        { toType: 'category', field: 'categoryIds', ids: categories.read(line, 'categories'), had: linked(id, 'category'), name: categories.name },
      ],
    }));
  }
  return async () => {
    const [counter] = await tx.db.select().from(workorderCounters).where(eq(workorderCounters.organizationId, tx.orgId));
    let last = Math.max(highest, counter?.last ?? 0);
    for (const w of waiting) w.number = ++last;
    const made = [(await teams.save()) && 'team', (await categories.save()) && 'category'].filter((k) => k !== false);
    await saveEntries(tx, sheet, 'workorder', workorders, entries);
    if (last) await tx.db.insert(workorderCounters).values({ organizationId: tx.orgId, last }).onConflictDoUpdate({ target: workorderCounters.organizationId, set: { last: sql`greatest(${workorderCounters.last}, excluded.last)` } });
    return made;
  };
}
