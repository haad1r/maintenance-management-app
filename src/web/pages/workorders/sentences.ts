import type { ChangeEntry } from '@shared/contracts/comment';
import type { Priority, WorkOrderStatus, WorkType } from '@shared/contracts/workorder';
import { describe, type Recurrence } from '@shared/recurrence';
import { units } from '../../ui/form/numbers';
import { PRIORITY, STATUS, WORK_TYPE } from '../../ui/workorder';
import { durationText } from './duration';

interface Formats {
  day(date: string): string;
  time(clock: string): string;
}
const and = new Intl.ListFormat('en', { type: 'conjunction' });

function single(name: string, from: string, to: string): string {
  if (!to) return `removed the ${name}`;
  return from ? `changed the ${name} from ${from} to ${to}` : `set the ${name} to ${to}`;
}
function listed(from: unknown, to: unknown, added: (names: string, many: boolean) => string, removed: (names: string, many: boolean) => string): string[] {
  const before = (from ?? []) as string[];
  const after = (to ?? []) as string[];
  const fresh = after.filter((n) => !before.includes(n));
  const gone = before.filter((n) => !after.includes(n));
  return [...(fresh.length ? [added(and.format(fresh), fresh.length > 1)] : []), ...(gone.length ? [removed(and.format(gone), gone.length > 1)] : [])];
}

/** What one history entry did, to follow the person's name. */
export function changeSentences({ verb, changes }: Pick<ChangeEntry, 'verb' | 'changes'>, { day, time }: Formats): string[] {
  if (verb === 'created') return ['created this work order'];
  if (verb === 'imported' && !Object.keys(changes).length) return ['imported this work order'];
  if (verb === 'repeated') return [`finished #${String(changes.previous?.to)}, so this one was created`];
  if (verb === 'answered') return [`filled in “${String(changes.field?.to)}”`];
  if (verb === 'corrective_created') return [`created the corrective work order #${String(changes.corrective?.to)}`];
  if (verb === 'shared') return ['shared this work order externally'];
  if (verb === 'share_changed') return ['changed how this work order is shared externally'];
  if (verb === 'unshared') return ['stopped sharing this work order externally'];
  if (verb === 'deleted') return ['deleted this work order'];
  const was = (key: string) => changes[key]?.from as number | null;
  const now = (key: string) => changes[key]?.to as never;
  switch (verb) {
    case 'timer_started': return ['started a timer'];
    case 'time_added': return [`recorded ${durationText(now('minutes'))} for ${now('person')}`];
    case 'time_changed': return [was('minutes') === now('minutes') ? `changed the time entry of ${now('person')}` : `changed the time of ${now('person')} from ${durationText(was('minutes'))} to ${durationText(now('minutes'))}`];
    case 'time_removed': return [`removed the time of ${now('person')}`];
    case 'part_used': return [`used ${units(now('quantity'))} of ${now('part')}`];
    case 'part_use_changed': return [was('quantity') === now('quantity') ? `changed where ${now('part')} was taken from` : `changed the use of ${now('part')} from ${units(was('quantity')!)} to ${units(now('quantity'))}`];
    case 'part_put_back': return [`put back ${units(now('quantity'))} of ${now('part')}`];
    case 'other_cost_added': return [`added the cost “${now('description')}”`];
    case 'other_cost_changed': return [`changed the cost “${now('description')}”`];
    case 'other_cost_removed': return [`removed the cost “${now('description')}”`];
  }
  const text = (v: unknown, show: (v: never) => string) => (v === null || v === undefined || v === '' ? '' : show(v as never));
  const quoted = (v: string) => `“${v}”`;
  const asIs = (v: string) => v;

  const moment = (which: 'due' | 'start'): string[] => {
    const date = changes[`${which}Date`];
    const clock = changes[`${which}Time`];
    if (!date) return clock ? [single(`${which} time`, text(clock.from, time), text(clock.to, time))] : [];
    const at = clock?.to ? ` at ${time(clock.to as string)}` : '';
    return [single(`${which} date`, text(date.from, day), text(date.to, day)) + (date.to ? at : '')];
  };
  const people = (key: 'assigneeIds' | 'teamIds') => listed(changes[key]?.from, changes[key]?.to, (n) => `assigned ${n}`, (n) => `unassigned ${n}`);
  const records = (key: string, one: string, several: string) =>
    listed(changes[key]?.from, changes[key]?.to, (n, many) => `added the ${many ? several : one} ${n}`, (n, many) => `removed the ${many ? several : one} ${n}`);
  const value = (key: string, name: string, show: (v: never) => string) => {
    const c = changes[key];
    return c ? [single(name, text(c.from, show), text(c.to, show))] : [];
  };
  const said = [
    ...value('status', 'status', (v: WorkOrderStatus) => STATUS[v].label),
    ...value('priority', 'priority', (v: Priority) => PRIORITY[v].label),
    ...value('workType', 'work type', (v: WorkType) => WORK_TYPE[v]),
    ...people('assigneeIds'),
    ...people('teamIds'),
    ...moment('due'),
    ...moment('start'),
    ...value('recurrence', 'recurrence', (v: Recurrence) => describe(v).replace('Every', 'every')),
    ...value('estimatedMinutes', 'estimated time', durationText),
    ...value('locationId', 'location', asIs),
    ...value('assetId', 'asset', asIs),
    ...value('customerId', 'customer', asIs),
    ...value('procedureId', 'procedure', asIs),
    ...records('categoryIds', 'category', 'categories'),
    ...records('vendorIds', 'vendor', 'vendors'),
    ...records('parts', 'part', 'parts'),
    ...value('title', 'title', quoted),
    ...['description', 'pictures', 'files'].filter((k) => k in changes).map((k) => `changed the ${k}`),
  ];
  return said.length ? said : ['updated this work order'];
}
