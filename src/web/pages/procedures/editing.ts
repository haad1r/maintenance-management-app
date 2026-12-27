import { CAN_SCORE, type Field, type FieldType, isField, type Item, outcomes } from '@shared/procedure';

export const newId = () => Math.random().toString(36).slice(2, 12);

/** Full points for the good answer, until the author decides otherwise. */
function usualScores(f: Field): Record<string, number> {
  if (!CAN_SCORE.includes(f.type)) return {};
  if (f.type === 'checkbox') return { true: 1 };
  if (f.type === 'inspection') return { pass: 1, flag: 0, fail: 0 };
  return Object.fromEntries(f.options.map((o) => [o.id, f.type === 'checklist' ? 1 : 0]));
}
export const withScores = (f: Field): Field => ({ ...f, scores: Object.fromEntries(Object.entries({ ...usualScores(f), ...f.scores }).filter(([o]) => outcomes(f).includes(o))) });

export function changeType(field: Field, type: FieldType, scoring: boolean): Field {
  const lists = type === 'choice' || type === 'checklist';
  const options = !lists ? [] : field.options.length ? field.options : [{ id: newId(), label: '' }, { id: newId(), label: '' }];
  const { meterId: _, ...rest } = field;
  const next: Field = { ...rest, type, options, scores: {}, ...(type === 'meter' ? { meterId: null } : {}) };
  return scoring ? withScores(next) : next;
}

export const newField = (type: FieldType, scoring: boolean): Field =>
  changeType({ id: newId(), type, label: '', showIf: null, description: '', link: '', fileIds: [], required: false, assignees: { people: [], teams: [] }, options: [], scores: {} }, type, scoring);
export const newTitle = (type: 'heading' | 'section'): Item => ({ id: newId(), type, label: '', showIf: null });
export const newNested = (): Item => ({ id: newId(), type: 'procedure', label: '', showIf: null, procedureId: null });

/** Earlier fields that a condition on this item can wait for. */
export const sourcesFor = (items: Item[], at: number): Field[] => items.slice(0, at).filter((i): i is Field => isField(i) && outcomes(i).length > 0);

/** Takes away conditions that no longer make sense, and says which items had them. */
export function settle(items: Item[]): { items: Item[]; dropped: string[] } {
  const dropped: string[] = [];
  const settled = items.map((item, n): Item => {
    if (!item.showIf) return item;
    const { field, is } = item.showIf;
    const source = sourcesFor(items, n).find((s) => s.id === field);
    const left = source ? is.filter((o) => outcomes(source).includes(o)) : [];
    if (source && left.length === is.length) return item;
    if (left.length) return { ...item, showIf: { field, is: left } };
    dropped.push(item.label || 'Unnamed');
    return { ...item, showIf: null };
  });
  return { items: settled, dropped };
}
