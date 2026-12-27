import { AlignLeft, Banknote, CalendarDays, CircleDot, ClipboardCheck, Gauge, Hash, Heading, type LucideIcon, ListChecks, ListTree, Paperclip, PenLine, Rows3, SquareCheck, ThumbsUp } from 'lucide-react';
import { type Field, type FieldType, INSPECTION, isField, type Item, outcomes, YES_NO } from '@shared/procedure';

export const FIELD: Record<FieldType, { label: string; icon: LucideIcon }> = {
  checkbox: { label: 'Checkbox', icon: SquareCheck },
  text: { label: 'Text', icon: AlignLeft },
  number: { label: 'Number', icon: Hash },
  amount: { label: 'Amount', icon: Banknote },
  choice: { label: 'Multiple Choice', icon: CircleDot },
  checklist: { label: 'Checklist', icon: ListChecks },
  inspection: { label: 'Inspection Check', icon: ClipboardCheck },
  yes_no: { label: 'Yes, No, N/A', icon: ThumbsUp },
  files: { label: 'Picture/File', icon: Paperclip },
  signature: { label: 'Signature', icon: PenLine },
  date: { label: 'Date', icon: CalendarDays },
  meter: { label: 'Meter Reading', icon: Gauge },
};
export const OTHER: Record<'heading' | 'section' | 'procedure', { label: string; icon: LucideIcon }> = {
  heading: { label: 'Heading', icon: Heading },
  section: { label: 'Section', icon: Rows3 },
  procedure: { label: 'Procedure', icon: ListTree },
};
export const metaOf = (item: Item) => (isField(item) ? FIELD[item.type] : OTHER[item.type]);

export const INSPECTION_LABEL: Record<(typeof INSPECTION)[number], string> = { pass: 'Pass', flag: 'Flag', fail: 'Fail' };
export const YES_NO_LABEL: Record<(typeof YES_NO)[number], string> = { yes: 'Yes', no: 'No', na: 'N/A' };

/** What an answer of a field with fixed answers is called. */
export function outcomeLabel(f: Field, outcome: string): string {
  switch (f.type) {
    case 'checkbox': return outcome === 'true' ? 'Ticked' : 'Not ticked';
    case 'inspection': return INSPECTION_LABEL[outcome as 'pass'] ?? outcome;
    case 'yes_no': return YES_NO_LABEL[outcome as 'yes'] ?? outcome;
    default: return f.options.find((o) => o.id === outcome)?.label || 'Unnamed option';
  }
}

/** For example "Shown when “Any leaks?” is Yes". */
export function conditionText(item: Item, items: Item[]): string {
  const source = item.showIf && items.find((i) => i.id === item.showIf!.field);
  if (!item.showIf || !source || !isField(source)) return '';
  const names = outcomes(source).filter((o) => item.showIf!.is.includes(o)).map((o) => outcomeLabel(source, o));
  return `Shown when “${source.label}” is ${names.join(' or ') || '…'}`;
}
