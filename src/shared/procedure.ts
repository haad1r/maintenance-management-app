import { z } from 'zod';
import { meterValue } from './meters';

export const FIELD_TYPES = ['checkbox', 'text', 'number', 'amount', 'choice', 'checklist', 'inspection', 'yes_no', 'files', 'signature', 'date', 'meter'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const INSPECTION = ['pass', 'flag', 'fail'] as const;
export const YES_NO = ['yes', 'no', 'na'] as const;

const id = z.string().regex(/^[\w-]{1,40}$/);
const label = z.string().trim().max(500).default('');
/** Shown only when an earlier field was answered in one of these ways. */
const showIf = z.object({ field: z.string().max(400), is: z.array(z.string().max(40)).max(50) }).nullable().default(null);
const link = z.string().trim().max(1000).refine((s) => !s || (/^https?:\/\//i.test(s) && URL.canParse(s)), 'Enter a full web address, starting with https://').default('');
const ids = z.array(z.uuid()).max(50).default([]);

const field = z.object({
  id,
  type: z.enum(FIELD_TYPES),
  label,
  showIf,
  description: z.string().trim().max(5000).default(''),
  link,
  fileIds: ids,
  required: z.boolean().default(false),
  /** Those who should fill this in. It then has to be filled in, like a required one. */
  assignees: z.object({ people: ids, teams: ids }).default({ people: [], teams: [] }),
  options: z.array(z.object({ id, label })).max(100).default([]),
  /** Points for each answer. */
  scores: z.record(z.string().max(40), z.number().int().min(0).max(1000)).default({}),
  /** The meter whose reading this asks for. Only on those fields. */
  meterId: z.uuid().nullable().optional(),
});
const title = z.object({ id, type: z.enum(['heading', 'section']), label, showIf });
const nested = z.object({ id, type: z.literal('procedure'), label, showIf, procedureId: z.uuid().nullable() });

export const MAX_ITEMS = 300;
export const procedureItems = z
  .array(z.discriminatedUnion('type', [field, title, nested]))
  .max(MAX_ITEMS, `A procedure can have up to ${MAX_ITEMS} items.`)
  .refine((items) => new Set(items.map((i) => i.id)).size === items.length, 'Two items have the same id.');

type Within = {
  /** The nested procedures this came from, outermost first. Only in published versions. */
  within?: string[];
};
export type Field = z.output<typeof field> & Within;
export type Item = Field | (z.output<typeof title> & Within) | (z.output<typeof nested> & Within);
export type Answer = boolean | number | string | string[] | null;
export type Answers = Record<string, Answer>;

export const isField = (i: Item): i is Field => i.type !== 'heading' && i.type !== 'section' && i.type !== 'procedure';
export const fieldsOf = (items: Item[]): Field[] => items.filter(isField);

/** The answers a condition can wait for. Empty for fields that cannot be used in one. */
export function outcomes(f: Field): string[] {
  switch (f.type) {
    case 'checkbox': return ['true', 'false'];
    case 'inspection': return [...INSPECTION];
    case 'yes_no': return [...YES_NO];
    case 'choice':
    case 'checklist': return f.options.map((o) => o.id);
    default: return [];
  }
}
export const CAN_SCORE: FieldType[] = ['checkbox', 'choice', 'checklist', 'inspection'];

const chosen = (f: Field, answer: Answer | undefined): string[] =>
  f.type === 'checkbox' ? [String(answer === true)] : Array.isArray(answer) ? answer : typeof answer === 'string' ? [answer] : [];

/** An unticked box and an empty text count as no answer. */
export const isAnswered = (answer: Answer | undefined): boolean =>
  answer !== undefined && answer !== null && answer !== false && !((typeof answer === 'string' || Array.isArray(answer)) && answer.length === 0);

/** Leaves out whatever its own condition hides, or that of the section or nested procedure it is in. */
export function shownItems(items: Item[], answers: Answers): Item[] {
  const shown = new Map<string, boolean>();
  const byId = new Map(items.map((i) => [i.id, i]));
  const sections = new Map<string, string>();
  return items.filter((item) => {
    const level = (item.within ?? []).join(' ');
    if (item.type === 'section') sections.delete(level);
    const around = [...(item.within ?? []), sections.get(level)].filter((x) => x !== undefined);
    const source = item.showIf && byId.get(item.showIf.field);
    const matches = !item.showIf || (!!source && isField(source) && shown.get(source.id) === true && chosen(source, answers[source.id]).some((a) => item.showIf!.is.includes(a)));
    const visible = matches && around.every((a) => shown.get(a) === true);
    shown.set(item.id, visible);
    if (item.type === 'section') sections.set(level, item.id);
    return visible;
  });
}

const mustAnswer = (f: Field) => f.required || f.assignees.people.length > 0 || f.assignees.teams.length > 0;

/** What still has to be filled in before the work is done. */
export const missingFields = (items: Item[], answers: Answers): Field[] =>
  fieldsOf(shownItems(items, answers)).filter((f) => mustAnswer(f) && !isAnswered(answers[f.id]));

export interface Score {
  earned: number;
  possible: number;
  /** Out of a hundred. */
  percent: number;
  /** Every field that counts has been answered. */
  complete: boolean;
}
/** Null when nothing that is shown counts. */
export function scoreOf(items: Item[], answers: Answers): Score | null {
  let [earned, possible, complete] = [0, 0, true];
  for (const f of fieldsOf(shownItems(items, answers))) {
    if (!CAN_SCORE.includes(f.type)) continue;
    const points = outcomes(f).map((o) => f.scores[o] ?? 0);
    possible += f.type === 'checklist' ? points.reduce((a, b) => a + b, 0) : Math.max(0, ...points);
    earned += chosen(f, answers[f.id]).reduce((sum, o) => sum + (f.scores[o] ?? 0), 0);
    if (f.type !== 'checkbox' && !isAnswered(answers[f.id]) && points.some((p) => p > 0)) complete = false;
  }
  return possible ? { earned, possible, percent: Math.round((100 * earned) / possible), complete } : null;
}

/** Whether this could be an answer to this field. Files are checked elsewhere. */
export function isAnswer(f: Field, answer: Answer): boolean {
  if (answer === null) return true;
  const list = (check: (s: string) => boolean, max: number) => Array.isArray(answer) && answer.length <= max && new Set(answer).size === answer.length && answer.every((a) => typeof a === 'string' && check(a));
  switch (f.type) {
    case 'checkbox': return typeof answer === 'boolean';
    case 'text': return typeof answer === 'string' && answer.length <= 10_000;
    case 'number': return typeof answer === 'number' && Number.isFinite(answer) && Math.abs(answer) < 1e15;
    case 'meter': return meterValue.safeParse(answer).success;
    case 'amount': return Number.isSafeInteger(answer) && Math.abs(answer as number) < 1e13;
    case 'choice':
    case 'inspection':
    case 'yes_no': return typeof answer === 'string' && outcomes(f).includes(answer);
    case 'checklist': return list((a) => outcomes(f).includes(a), 100);
    case 'date': return typeof answer === 'string' && z.iso.date().safeParse(answer).success;
    case 'files': return list((a) => z.uuid().safeParse(a).success, 20);
    case 'signature': return list((a) => z.uuid().safeParse(a).success, 1);
  }
}

/** What keeps a procedure from being published, by the path of the item and its part. */
export function checkItems(items: Item[]): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!items.some((i) => isField(i) || i.type === 'procedure')) errors.items = 'Add at least one field.';
  items.forEach((item, n) => {
    const say = (part: string, message: string) => void (errors[`items.${n}.${part}`] ??= message);
    if (item.type === 'procedure') {
      if (!item.procedureId) say('procedureId', 'Choose a procedure.');
    } else if (!item.label) say('label', isField(item) ? 'Enter a name for this field.' : 'Enter a title.');
    if (item.type === 'meter' && !item.meterId) say('meterId', 'Choose a meter.');
    if (item.type === 'choice' || item.type === 'checklist') {
      if (!item.options.length) say('options', 'Add at least one option.');
      else if (item.options.some((o) => !o.label)) say('options', 'Every option needs a name.');
      else if (new Set(item.options.map((o) => o.id)).size !== item.options.length) say('options', 'Two options have the same id.');
    }
    if (!item.showIf) return;
    const source = items.slice(0, n).find((i) => i.id === item.showIf!.field);
    const possible = source && isField(source) ? outcomes(source) : [];
    if (!possible.length) say('showIf', 'This condition needs an earlier field with fixed answers.');
    else if (!item.showIf.is.length || item.showIf.is.some((o) => !possible.includes(o))) say('showIf', 'Choose which answers show this.');
  });
  return errors;
}

/** A nested procedure's items as part of another: new ids, so the same one can be used twice. */
export const placeInside = (container: string, items: Item[]): Item[] =>
  items.map((i) => ({
    ...i,
    id: `${container}.${i.id}`,
    within: [container, ...(i.within ?? []).map((w) => `${container}.${w}`)],
    showIf: i.showIf && { ...i.showIf, field: `${container}.${i.showIf.field}` },
  }));
