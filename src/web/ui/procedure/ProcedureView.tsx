import { ChevronDown, ChevronUp, ExternalLink, GitBranch } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { FileRef } from '@shared/contracts/common';
import type { Named } from '@shared/contracts/procedure';
import { type Answer, type Answers, type Field, isField, type Item, shownItems } from '@shared/procedure';
import { Avatar } from '../display';
import { cx } from '../cx';
import { AnswerInput, FileChips } from './AnswerInput';
import { conditionText } from './meta';

interface Props {
  items: Item[];
  named: Named;
  /** Left out in the library, where every item shows with what it depends on. */
  answers?: Answers;
  onAnswer?: ((field: Field, answer: Answer, files?: FileRef[]) => void) | undefined;
  /** Off where nothing is kept, so there is nowhere for files to go. */
  canAttach?: boolean;
  /** The files someone gave as an answer. */
  filesOf?: (fieldId: string) => FileRef[];
  /** Fields to point out because they still need an answer. */
  missing?: Set<string>;
  /** Below a field, such as who answered it. */
  below?: ((field: Field) => ReactNode) | undefined;
}

export const fieldElementId = (id: string) => `field-${id}`;

/** A procedure's items in order: to look at, or to fill in. */
export function ProcedureView({ items, named, answers, onAnswer, canAttach = true, filesOf, missing, below }: Props) {
  const [folded, setFolded] = useState<string[]>([]);
  const shown = answers ? shownItems(items, answers) : items;
  let section: string | null = null;
  return (
    <div className="flex flex-col gap-4">
      {shown.map((item) => {
        const condition = !answers && conditionText(item, items);
        const note = condition && <p className="flex items-center gap-1.5 text-[13px] text-muted"><GitBranch size={13} className="shrink-0" aria-hidden />{condition}</p>;
        if (item.type === 'section') section = item.id;
        const hidden = section !== null && folded.includes(section);
        if (item.type === 'section') {
          return (
            <div key={item.id} className="flex flex-col gap-1 border-t border-line pt-4 first:border-t-0 first:pt-0">
              <button type="button" aria-expanded={!hidden} onClick={() => setFolded(hidden ? folded.filter((f) => f !== item.id) : [...folded, item.id])} className="flex items-center justify-between rounded text-left text-lg font-semibold">
                {item.label}{hidden ? <ChevronDown size={18} className="text-primary" aria-hidden /> : <ChevronUp size={18} className="text-primary" aria-hidden />}
              </button>
              {note}
            </div>
          );
        }
        if (hidden && !missing?.has(item.id)) return null;
        if (!isField(item)) return <div key={item.id} className="flex flex-col gap-1 pt-2"><h3 className={item.type === 'heading' ? 'text-lg font-semibold' : 'font-semibold text-muted'}>{item.label || 'Procedure'}</h3>{note}</div>;
        const files = named.files.filter((f) => item.fileIds.includes(f.id));
        const meter = item.type === 'meter' ? named.meters.find((m) => m.id === item.meterId) : undefined;
        const people = named.people.filter((p) => item.assignees.people.includes(p.id));
        const teams = named.teams.filter((t) => item.assignees.teams.includes(t.id));
        return (
          <section key={item.id} id={fieldElementId(item.id)} tabIndex={-1} aria-label={item.label} className={cx('flex flex-col gap-3 rounded border bg-white p-4 outline-offset-2', missing?.has(item.id) ? 'border-danger' : 'border-line')}>
            {(item.type !== 'checkbox' || item.required) && (
              <p className="wrap-anywhere">{item.type !== 'checkbox' && item.label}{item.required && <span className="text-danger">{item.type === 'checkbox' ? 'Required' : ' *'}<span className="sr-only">{item.type !== 'checkbox' && ' Required'}</span></span>}</p>
            )}
            {item.description && <p className="whitespace-pre-line text-muted wrap-anywhere">{item.description}</p>}
            {item.link && <a href={item.link} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-accent wrap-anywhere hover:underline"><ExternalLink size={14} className="shrink-0" aria-hidden />{item.link}</a>}
            <FileChips files={files} />
            <AnswerInput field={item} unit={meter?.unit} value={answers?.[item.id]} files={filesOf?.(item.id) ?? []} onAnswer={onAnswer && (canAttach || (item.type !== 'files' && item.type !== 'signature')) ? (answer, added) => onAnswer(item, answer, added) : undefined} />
            {meter && <p className="text-[13px] text-muted">Meter: {meter.name}{meter.deleted && ' (deleted)'}</p>}
            {(people.length > 0 || teams.length > 0) && (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">Assigned to
                {[...people.map((p) => ({ id: p.id, name: p.name, src: p.avatarUrl })), ...teams.map((t) => ({ id: t.id, name: t.name, src: null }))].map((a) => <span key={a.id} className="inline-flex items-center gap-1.5 text-ink"><Avatar name={a.name} src={a.src} size={16} />{a.name}</span>)}
              </p>
            )}
            {note}
            {missing?.has(item.id) && <p className="text-danger">Fill this in to finish the work.</p>}
            {below?.(item)}
          </section>
        );
      })}
    </div>
  );
}
