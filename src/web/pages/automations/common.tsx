import { Bell, CalendarClock, CircleCheck, Gauge, Import, Inbox, type LucideIcon, Network } from 'lucide-react';
import type { Condition, Trigger } from '@shared/automation';
import type { Action, ActionKind, Automation, RunOutcome } from '@shared/contracts/automation';
import { valueText } from '@shared/meters';
import { WEEKDAYS } from '@shared/recurrence';
import type { Kind } from '../../ui/detail/record';
import { ASSET_STATUS, DOWNTIME } from '../assets/status';

export const automationKind: Kind = { entity: 'automation', name: 'Automation', path: '/automations', resource: 'automations' };

export const WHEN: Record<Trigger['when'], string> = { any: 'Anything', above: 'Above', below: 'Below', between: 'Between', outside: 'Outside' };
export const CONDITION: Record<Condition['kind'], { label: string; icon: LucideIcon }> = {
  asset_status: { label: 'Asset Status', icon: CircleCheck },
  hours: { label: 'Days and Hours', icon: CalendarClock },
};
export const ACTION: Record<ActionKind, { label: string; icon: LucideIcon; /** When it could not be done. */ failed: string }> = {
  create_workorder: { label: 'Create Work Order', icon: Inbox, failed: 'The work order was not created' },
  create_request: { label: 'Create Request', icon: Import, failed: 'The request was not created' },
  change_asset_status: { label: 'Change Asset Status', icon: Network, failed: 'The asset status was not changed' },
  notify: { label: 'Send Notification', icon: Bell, failed: 'The notification was not sent' },
};
export const TriggerIcon = Gauge;
export const OUTCOME: Record<RunOutcome, { label: string; text: string }> = {
  ran: { label: 'Ran', text: 'text-c-green' },
  failed: { label: 'Failed', text: 'text-danger' },
  skipped: { label: 'Held Back', text: 'text-muted' },
};

/** As in "is above 100 hours". */
export function limitText({ when, value, upTo }: Trigger, unit: string): string {
  if (when === 'any') return 'is recorded';
  if (when === 'between' || when === 'outside') return `is ${when} ${value!.toLocaleString('en-US')} ${when === 'between' ? 'and' : 'to'} ${valueText(upTo!, unit)}`;
  return `is ${when} ${valueText(value!, unit)}`;
}

function daysText(weekdays: number[]): string {
  if (weekdays.length === 7) return 'Every day';
  // Weeks are read from Monday.
  const days = weekdays.map((d) => (d + 6) % 7).sort((a, b) => a - b);
  const name = (d: number) => WEEKDAYS[(d + 1) % 7]!;
  const inRow = days.length > 2 && days.at(-1)! - days[0]! === days.length - 1;
  return inRow ? `${name(days[0]!)} to ${name(days.at(-1)!)}` : days.map(name).join(', ');
}

export function conditionText(c: Condition, time: (clock: string) => string): string {
  if (c.kind === 'asset_status') return `The asset is ${c.is.map((s) => ASSET_STATUS[s]).join(' or ')}`;
  if (c.from === c.to) return `${daysText(c.weekdays)}, all day`;
  return `${daysText(c.weekdays)}, from ${time(c.from)} to ${time(c.to)}${c.to < c.from ? ' the next day' : ''}`;
}

/** What it does, and the details that go with it. */
export function actionText(a: Action, { people, teams, templates }: Pick<Automation, 'people' | 'teams' | 'templates'>): { what: string; more: string[] } {
  const names = (userIds: string[], teamIds: string[]) => [
    ...userIds.flatMap((id) => people.filter((p) => p.id === id).map((p) => (p.active ? p.name : `${p.name} (deactivated)`))),
    ...teamIds.flatMap((id) => teams.filter((t) => t.id === id).map((t) => t.name)),
  ].join(', ');
  switch (a.kind) {
    case 'create_workorder': {
      const template = templates.find((t) => t.id === a.templateId);
      const who = names(a.assigneeIds, a.teamIds);
      return {
        what: `Create a work order: ${a.title}`,
        more: [
          template && `From the template ${template.name}${template.deleted ? ' (deleted)' : ''}`,
          who && `For ${who}`,
          a.dueInDays !== null && (a.dueInDays === 0 ? 'Due the same day' : `Due after ${a.dueInDays} ${a.dueInDays === 1 ? 'day' : 'days'}`),
          a.description,
        ].filter((t): t is string => !!t),
      };
    }
    case 'create_request': return { what: `Create a request: ${a.title}`, more: a.description ? [a.description] : [] };
    case 'change_asset_status': return { what: `Set the asset to ${ASSET_STATUS[a.status]}`, more: a.status === 'offline' ? [`${DOWNTIME[a.downtimeType!]} downtime${a.reason && `: ${a.reason}`}`] : [] };
    case 'notify': return { what: `Tell ${names(a.userIds, a.teamIds)}`, more: [a.message] };
  }
}
