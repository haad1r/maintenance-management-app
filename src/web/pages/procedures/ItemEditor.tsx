import { ArrowDown, ArrowUp, Copy, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { FileRef } from '@shared/contracts/common';
import { CAN_SCORE, type Field, FIELD_TYPES, type FieldType, isField, type Item, outcomes } from '@shared/procedure';
import { Button, Checkbox, IconButton, Input, Select, TextArea } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { meterSource, peopleSource, type PickItem, procedureSource } from '../../ui/pickers/sources';
import { conditionText, FIELD, metaOf, outcomeLabel } from '../../ui/procedure/meta';
import { changeType, newId, sourcesFor, withScores } from './editing';

/** What the ids inside the items stand for, kept beside them while editing. */
export interface Known {
  picks: Map<string, PickItem>;
  files: Map<string, FileRef>;
}
interface Props {
  items: Item[];
  at: number;
  /** Messages by part, such as `label`. */
  errors: Record<string, string>;
  scoring: boolean;
  known: Known;
  /** Something that finishes later, such as an upload, gives a function, since the item may have changed meanwhile. */
  onChange(item: Item | ((now: Item) => Item)): void;
}

const gone = (id: string): PickItem => ({ id, name: 'No longer available', gone: 'deleted' });

function Options({ field, error, onChange }: { field: Field; error: string | undefined; onChange(options: Field['options']): void }) {
  return (
    <div role="group" aria-label="Options" className="flex flex-col gap-2">
      <span className="font-semibold">Options</span>
      {field.options.map((o, n) => (
        <div key={o.id} className="flex items-start gap-2">
          <div className="flex-1"><Input hideLabel label={`Option ${n + 1}`} placeholder={`Option ${n + 1}`} value={o.label} error={error && !o.label ? error : undefined} onChange={(label) => onChange(field.options.map((x) => (x === o ? { ...x, label } : x)))} /></div>
          <IconButton label={`Remove option ${n + 1}`} className="mt-1" onClick={() => onChange(field.options.filter((x) => x !== o))}><X size={16} aria-hidden /></IconButton>
        </div>
      ))}
      {error && field.options.every((o) => o.label) && <p role="alert" tabIndex={-1} className="text-danger">{error}</p>}
      <Button variant="text" size="sm" className="self-start" icon={<Plus size={15} aria-hidden />} onClick={() => onChange([...field.options, { id: newId(), label: '' }])}>Add Option</Button>
    </div>
  );
}

function Points({ field, onChange }: { field: Field; onChange(scores: Field['scores']): void }) {
  // An unticked box earns nothing.
  const counted = outcomes(field).filter((o) => o !== 'false');
  if (!counted.length) return null;
  return (
    <div role="group" aria-label="Points" className="flex flex-col gap-2">
      <span className="font-semibold">Points</span>
      <div className="flex flex-wrap gap-4">
        {counted.map((o) => (
          <span key={o} className="flex items-center gap-2">
            <span aria-hidden>{outcomeLabel(field, o)}</span>
            <span className="w-20"><Input hideLabel label={`Points for ${outcomeLabel(field, o)}`} type="number" min={0} max={1000} value={String(field.scores[o] ?? 0)} onChange={(v) => onChange({ ...field.scores, [o]: Math.min(1000, Math.max(0, Math.round(Number(v)) || 0)) })} /></span>
          </span>
        ))}
      </div>
    </div>
  );
}

function Condition({ items, at, error, onChange }: Pick<Props, 'items' | 'at' | 'onChange'> & { error: string | undefined }) {
  const item = items[at]!;
  const sources = sourcesFor(items, at);
  const source = sources.find((s) => s.id === item.showIf?.field);
  const is = item.showIf?.is ?? [];
  return (
    <div className="flex flex-col gap-3">
      <Select label="Show Only When" value={item.showIf?.field ?? 'always'} disabled={!sources.length} error={error} hint={sources.length ? undefined : 'Needs an earlier field with fixed answers, such as a checkbox or an inspection check.'}
        options={[{ value: 'always', label: 'Always shown' }, ...sources.map((s) => ({ value: s.id, label: s.label || `Unnamed ${FIELD[s.type].label.toLowerCase()}` }))]}
        onChange={(field) => onChange({ ...item, showIf: field === 'always' ? null : { field, is: [] } })} />
      {source && (
        <div role="group" aria-label="Is any of" className="flex flex-wrap gap-4">
          {outcomes(source).map((o) => <Checkbox key={o} label={outcomeLabel(source, o)} checked={is.includes(o)} onChange={(on) => onChange({ ...item, showIf: { field: source.id, is: outcomes(source).filter((x) => (x === o ? on : is.includes(x))) } })} />)}
        </div>
      )}
    </div>
  );
}

function FieldParts({ field, scoring, errors, known, onChange }: { field: Field } & Pick<Props, 'scoring' | 'errors' | 'known' | 'onChange'>) {
  const { people, teams } = field.assignees;
  const [more, setMore] = useState(!!(field.description || field.link || field.fileIds.length || people.length || teams.length));
  const open = more || !!(errors.description || errors.link || errors.fileIds || errors.assignees);
  const files = field.fileIds.flatMap((id) => known.files.get(id) ?? []);
  return (
    <>
      {field.type === 'meter' && (
        <RecordPicker label="Meter" source={meterSource} required value={field.meterId ? [known.picks.get(field.meterId) ?? gone(field.meterId)] : []} error={errors.meterId} onChange={([chosen]) => {
          if (chosen) known.picks.set(chosen.id, chosen);
          onChange({ ...field, meterId: chosen?.id ?? null });
        }} />
      )}
      {(field.type === 'choice' || field.type === 'checklist') && <Options field={field} error={errors.options} onChange={(options) => onChange(scoring ? withScores({ ...field, options }) : { ...field, options })} />}
      {scoring && CAN_SCORE.includes(field.type) && <Points field={field} onChange={(scores) => onChange({ ...field, scores })} />}
      {!open ? <Button variant="text" size="sm" className="self-start" onClick={() => setMore(true)}>More Options</Button> : (
        <>
          <TextArea label="Instructions" placeholder="Explain how to do this" value={field.description} onChange={(description) => onChange({ ...field, description })} error={errors.description} />
          <Input label="Link" placeholder="https://" value={field.link} onChange={(link) => onChange({ ...field, link })} error={errors.link} />
          <FilePicker label="Attachments" kind="files" value={files} error={errors.fileIds} onChange={(change) => {
            onChange((now) => {
              if (!isField(now)) return now;
              const next = typeof change === 'function' ? change(now.fileIds.flatMap((id) => known.files.get(id) ?? [])) : change;
              for (const f of next) known.files.set(f.id, f);
              return { ...now, fileIds: next.map((f) => f.id) };
            });
          }} />
          <RecordPicker label="Assigned To" source={peopleSource} multiple value={[...teams, ...people].map((id) => known.picks.get(id) ?? gone(id))} error={errors.assignees} onChange={(list) => {
            for (const p of list) known.picks.set(p.id, p);
            const isTeam = (p: PickItem) => p.kind === 'team' || teams.includes(p.id);
            onChange({ ...field, assignees: { people: list.filter((p) => !isTeam(p)).map((p) => p.id), teams: list.filter(isTeam).map((p) => p.id) } });
          }} />
        </>
      )}
    </>
  );
}

const typeOptions = FIELD_TYPES.map((t) => {
  const Icon = FIELD[t].icon;
  return { value: t, label: FIELD[t].label, icon: <Icon size={15} className="text-primary" aria-hidden /> };
});

function ItemEditor({ items, at, errors, scoring, known, onChange }: Props) {
  const item = items[at]!;
  return (
    <div className="flex flex-col gap-5">
      {item.type === 'procedure' ? (
        <RecordPicker label="Procedure" source={procedureSource} value={item.procedureId ? [known.picks.get(item.procedureId) ?? gone(item.procedureId)] : []} error={errors.procedureId} onChange={([chosen]) => {
          if (chosen) known.picks.set(chosen.id, chosen);
          onChange({ ...item, procedureId: chosen?.id ?? null, label: chosen?.name ?? '' });
        }} />
      ) : (
        <div className="flex items-start gap-3 max-md:flex-col max-md:items-stretch">
          <div className="min-w-0 flex-1">
            <Input label={isField(item) ? 'Field Name' : `${metaOf(item).label} Title`} required autoFocus={!item.label} maxLength={500} placeholder={isField(item) ? 'What should be done or checked?' : 'Enter a title'} value={item.label} error={errors.label} onChange={(label) => onChange({ ...item, label })} />
          </div>
          {isField(item) && <div className="w-52 max-md:w-full"><Select<FieldType> label="Type" value={item.type} options={typeOptions} onChange={(type) => onChange(changeType(item, type, scoring))} /></div>}
        </div>
      )}
      {isField(item) && <FieldParts field={item} scoring={scoring} errors={errors} known={known} onChange={onChange} />}
      <Condition items={items} at={at} error={errors.showIf} onChange={onChange} />
    </div>
  );
}

interface CardProps extends Props {
  open: boolean;
  onOpen(): void;
  onMove(by: 1 | -1): void;
  onCopy(): void;
  onDelete(): void;
}
/** One item: a line to open, or everything about it while it is open. */
export function ItemCard({ open, onOpen, onMove, onCopy, onDelete, ...props }: CardProps) {
  const { items, at, errors } = props;
  const item = items[at]!;
  const { icon: Icon, label: type } = metaOf(item);
  const name = item.label || `Unnamed ${type.toLowerCase()}`;
  const mistake = Object.values(errors)[0];
  const condition = conditionText(item, items);
  if (!open) {
    return (
      <li className={cx('rounded border bg-white', mistake ? 'border-danger' : 'border-line')}>
        <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded p-4 text-left hover:bg-row">
          <Icon size={17} className="shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className={cx('wrap-anywhere', !isField(item) && 'text-lg font-semibold', !item.label && 'text-muted italic')}>{name}</span>
            {condition && <span className="block text-[13px] text-muted">{condition}</span>}
            {mistake && <span className="block text-[13px] text-danger">{mistake}</span>}
          </span>
          <span className="shrink-0 text-[13px] text-muted">{type}{isField(item) && item.required && ', required'}</span>
        </button>
      </li>
    );
  }
  return (
    <li className="rounded border border-l-4 border-primary bg-white">
      <div className="p-4"><ItemEditor {...props} /></div>
      <div className="flex items-center gap-1 border-t border-line px-4 py-2 max-md:px-2">
        {isField(item) && <Checkbox label="Required" checked={item.required} onChange={(required) => props.onChange({ ...item, required })} />}
        <IconButton label="Move up" className="ml-auto" disabled={at === 0} onClick={() => onMove(-1)}><ArrowUp size={16} aria-hidden /></IconButton>
        <IconButton label="Move down" disabled={at === items.length - 1} onClick={() => onMove(1)}><ArrowDown size={16} aria-hidden /></IconButton>
        <IconButton label="Duplicate" onClick={onCopy}><Copy size={16} aria-hidden /></IconButton>
        <IconButton label="Delete" onClick={onDelete}><Trash2 size={16} aria-hidden /></IconButton>
      </div>
    </li>
  );
}
