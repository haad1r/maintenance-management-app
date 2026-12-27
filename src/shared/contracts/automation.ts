import { z } from 'zod';
import { TRIGGER_KINDS } from '../automation';
import { meterValue } from '../meters';
import type { Permission } from '../permissions';
import { ASSET_STATUSES, DOWNTIME_TYPES } from './asset';
import { idList, longText, recordName, version, type RecordRef } from './common';
import type { PersonRef, TeamRef } from './people';
import type { NamedMeter } from './procedure';
import { PRIORITIES } from './workorder';

export const ACTION_KINDS = ['create_workorder', 'create_request', 'change_asset_status', 'notify'] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

/** What whoever saves an automation must be allowed to do themselves. */
export const ACTION_NEEDS: Record<ActionKind, Permission> = { create_workorder: 'workorder.create', create_request: 'request.create', change_asset_status: 'asset.change_status', notify: 'meter.view' };

const trigger = z.object({
  meterId: z.uuid('Choose a meter.'),
  when: z.enum(TRIGGER_KINDS),
  value: meterValue.nullable().default(null),
  upTo: meterValue.nullable().default(null),
});
const triggers = z.array(trigger).min(1, 'Add at least one trigger.').max(10, 'Add up to 10 triggers.').superRefine((list, issues) => {
  list.forEach(({ when, value, upTo }, n) => {
    const say = (part: string, message: string) => issues.addIssue({ code: 'custom', path: [n, part], message });
    if (when !== 'any' && value === null) say('value', 'Enter a number.');
    if (when !== 'between' && when !== 'outside') return;
    if (upTo === null) say('upTo', 'Enter a number.');
    else if (value !== null && upTo <= value) say('upTo', 'Enter more than the first number.');
  });
});

const time = z.iso.time({ precision: -1, message: 'Enter a valid time.' });
const condition = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('asset_status'), is: z.array(z.enum(ASSET_STATUSES)).min(1, 'Choose at least one status.') }),
  z.object({ kind: z.literal('hours'), weekdays: z.array(z.number().int().min(0).max(6)).min(1, 'Choose at least one day.'), from: time, to: time }),
]);

const title = z.string('Enter a title.').trim().min(1, 'Enter a title.').max(250);
const description = longText.default('');
const priority = z.enum(PRIORITIES).default('none');
const ids = idList.default([]);
const action = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('create_workorder'),
    /** Fills in what is left empty here. */
    templateId: z.uuid().nullable().default(null),
    title, description, priority,
    assigneeIds: ids,
    teamIds: ids,
    /** Counted from the day of the reading. */
    dueInDays: z.number('Enter a number of days.').int('Enter whole days.').min(0, 'Enter 0 or more.').max(365, 'Enter 365 or less.').nullable().default(null),
  }),
  z.object({ kind: z.literal('create_request'), title, description, priority }),
  z.object({ kind: z.literal('change_asset_status'), status: z.enum(ASSET_STATUSES), downtimeType: z.enum(DOWNTIME_TYPES).nullable().default(null), reason: z.string().trim().max(200).default('') }),
  z.object({ kind: z.literal('notify'), userIds: ids, teamIds: ids, message: z.string('Enter a message.').trim().min(1, 'Enter a message.').max(300, 'Use 300 characters or fewer.') }),
]);
const actions = z.array(action).min(1, 'Add at least one action.').max(10, 'Add up to 10 actions.').superRefine((list, issues) => {
  list.forEach((a, n) => {
    if (a.kind === 'notify' && !a.userIds.length && !a.teamIds.length) issues.addIssue({ code: 'custom', path: [n, 'userIds'], message: 'Choose who to tell.' });
    if (a.kind === 'change_asset_status' && a.status === 'offline' && !a.downtimeType) issues.addIssue({ code: 'custom', path: [n, 'downtimeType'], message: 'Choose planned or unplanned.' });
  });
});
export type Action = z.output<typeof action>;

const fields = {
  name: recordName,
  description: longText,
  enabled: z.boolean(),
  /** Any one of them is enough. */
  triggers,
  /** All of them must hold. */
  conditions: z.array(condition).max(10, 'Add up to 10 conditions.'),
  actions,
  /** After it ran, it waits this long before it can run again. */
  throttleHours: z.number('Enter a number of hours.').int('Enter whole hours.').min(1, 'Enter 1 or more.').max(8760, 'Enter 8,760 or less.').nullable(),
};
export const createAutomation = z.object(fields).partial().required({ name: true, triggers: true, actions: true });
export const updateAutomation = z.object(fields).partial().extend({ version });
export const setEnabled = z.object({ enabled: z.boolean() });

export const RUN_OUTCOMES = ['ran', 'failed', 'skipped'] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];
export interface ActionResult {
  kind: ActionKind;
  ok: boolean;
  /** What went wrong or was left out. */
  message: string;
  /** What it made. */
  ref: { type: 'workorder' | 'request'; id: string; number: number } | null;
}
export interface AutomationRun {
  id: string;
  at: string | Date;
  outcome: RunOutcome;
  /** Why it was held back. */
  reason: string;
  meter: NamedMeter;
  value: number;
  results: ActionResult[];
}
export interface Automation {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  triggers: z.output<typeof trigger>[];
  conditions: z.output<typeof condition>[];
  actions: Action[];
  throttleHours: number | null;
  /** The names behind the ids above. */
  meters: (NamedMeter & { asset: RecordRef | null })[];
  templates: RecordRef[];
  people: PersonRef[];
  teams: TeamRef[];
  lastRun: { at: string | Date; outcome: RunOutcome } | null;
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
