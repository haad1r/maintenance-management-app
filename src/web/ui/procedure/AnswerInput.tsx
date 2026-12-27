import { File as FileIcon } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { FileRef } from '@shared/contracts/common';
import { type Answer, type Field, INSPECTION, YES_NO } from '@shared/procedure';
import { Button, Checkbox, Input, TextArea } from '../controls';
import { cx } from '../cx';
import { FilePicker } from '../pickers/FilePicker';
import { bigNumberIn } from '../form/numbers';
import { INSPECTION_LABEL, YES_NO_LABEL } from './meta';
import { SignaturePad } from './SignaturePad';

export const FileChips = ({ files }: { files: FileRef[] }) => files.length > 0 && (
  <ul className="flex flex-wrap gap-2">
    {files.map((f) => (
      <li key={f.id}><a href={f.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded border border-line bg-white p-1.5 hover:bg-hover">
        {f.thumbnailUrl ? <img src={f.thumbnailUrl} alt={f.name} className="h-16 rounded object-contain" /> : <><FileIcon size={15} className="text-primary" aria-hidden />{f.name}</>}
      </a></li>
    ))}
  </ul>
);

interface Props {
  field: Field;
  value: Answer | undefined;
  /** Without it the field only shows what it will ask for. */
  onAnswer?: ((answer: Answer, files?: FileRef[]) => void) | undefined;
  /** What a meter measures in. */
  unit?: string | undefined;
  /** The answer's files. */
  files?: FileRef[];
}

const CHOSEN: Record<string, string> = {
  pass: 'bg-c-green text-white', flag: 'bg-c-orange text-white', fail: 'bg-c-red text-white',
  yes: 'bg-primary text-white', no: 'bg-primary text-white', na: 'bg-c-grey text-white',
};

/** Choosing the same one again takes the answer back. */
function OneOf({ field, value, onAnswer, options, tiles }: Pick<Props, 'field' | 'value' | 'onAnswer'> & { options: { id: string; label: string }[]; tiles: boolean }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = options.findIndex((o) => o.id === value);
  const move = (by: number, from: number) => refs.current[(from + by + options.length) % options.length]?.focus();
  return (
    <div role="radiogroup" aria-label={field.label} className={tiles ? 'grid grid-cols-3 gap-2' : 'flex flex-col gap-1'}>
      {options.map((o, n) => {
        const on = o.id === value;
        return (
          <button key={o.id} ref={(el) => void (refs.current[n] = el)} type="button" role="radio" aria-checked={on} disabled={!onAnswer} tabIndex={n === Math.max(at, 0) ? 0 : -1} onClick={() => onAnswer?.(on ? null : o.id)}
            onKeyDown={(e) => {
              const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
              if (!by) return;
              e.preventDefault();
              move(by, n);
            }}
            className={tiles ? cx('h-10 rounded font-medium', on ? CHOSEN[o.id] : 'bg-canvas text-muted enabled:hover:bg-tint') : 'flex items-center gap-3 rounded px-1 py-1.5 text-left enabled:hover:bg-hover'}>
            {!tiles && <span aria-hidden className={cx('flex size-[18px] shrink-0 items-center justify-center rounded-full border', on ? 'border-primary' : 'border-faint')}>{on && <span className="size-2.5 rounded-full bg-primary" />}</span>}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Keeps what is being typed until leaving the box, then hands it over. */
function Typed({ field, value, onAnswer }: Pick<Props, 'field' | 'value' | 'onAnswer'>) {
  const shown = value === undefined || value === null ? '' : field.type === 'amount' ? ((value as number) / 100).toFixed(2) : String(value);
  const [text, setText] = useState(shown);
  const [error, setError] = useState('');
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) setText(shown);
  }, [shown]);
  const finish = () => {
    typing.current = false;
    if (field.type === 'date') return text === shown ? undefined : onAnswer?.(text || null);
    if (text === shown) return setError('');
    if (field.type === 'text') return onAnswer?.(text.trim() || null);
    const empty = !text.trim();
    const number = bigNumberIn(text.replace('$', ''));
    if (!empty && Number.isNaN(number)) return setError('Enter a number.');
    setError('');
    onAnswer?.(empty ? null : field.type === 'amount' ? Math.round(number * 100) : number);
  };
  const common = { label: field.label, hideLabel: true, value: text, disabled: !onAnswer, error: error || undefined, onBlur: finish, onChange: (v: string) => ((typing.current = true), setText(v)) };
  if (field.type === 'date') return <Input {...common} type="date" max="9999-12-31" className="max-w-60" />;
  if (field.type === 'text' && !onAnswer && shown) return <p className="whitespace-pre-line wrap-anywhere">{shown}</p>;
  if (field.type === 'text') return <TextArea {...common} rows={2} maxLength={10_000} placeholder={onAnswer ? 'Enter text' : 'Text is entered here'} />;
  return <Input {...common} inputMode="decimal" placeholder={field.type === 'amount' ? '0.00' : onAnswer ? 'Enter a number' : 'A number is entered here'} className="max-w-60" />;
}

function AnswerFiles({ field, onAnswer, files }: { field: Field; onAnswer: NonNullable<Props['onAnswer']>; files: FileRef[] }) {
  // Several uploads can finish before the list has been drawn again.
  const latest = useRef(files);
  latest.current = files;
  return <FilePicker hideLabel label={field.label} kind="files" value={files} onChange={(change) => {
    latest.current = typeof change === 'function' ? change(latest.current) : change;
    onAnswer(latest.current.length ? latest.current.map((f) => f.id) : null, latest.current);
  }} />;
}

const Placeholder = ({ children }: { children: ReactNode }) => <p className="flex h-20 items-center justify-center rounded bg-canvas text-muted italic">{children}</p>;

export function AnswerInput({ field, value, onAnswer, files = [], unit }: Props) {
  switch (field.type) {
    case 'checkbox':
      return <Checkbox label={field.label} checked={value === true} disabled={!onAnswer} onChange={(on) => onAnswer?.(on ? true : null)} />;
    case 'text':
    case 'number':
    case 'amount':
    case 'date':
      return <Typed field={field} value={value} onAnswer={onAnswer} />;
    case 'meter':
      return <div className="flex items-start gap-3"><Typed field={field} value={value} onAnswer={onAnswer} />{unit && <span className="pt-2.5 text-muted">{unit}</span>}</div>;
    case 'inspection':
      return <OneOf tiles field={field} value={value} onAnswer={onAnswer} options={INSPECTION.map((id) => ({ id, label: INSPECTION_LABEL[id] }))} />;
    case 'yes_no':
      return <OneOf tiles field={field} value={value} onAnswer={onAnswer} options={YES_NO.map((id) => ({ id, label: YES_NO_LABEL[id] }))} />;
    case 'choice':
      return <OneOf tiles={false} field={field} value={value} onAnswer={onAnswer} options={field.options} />;
    case 'checklist': {
      const chosen = Array.isArray(value) ? value : [];
      return (
        <div role="group" aria-label={field.label} className="flex flex-col gap-2.5 px-1">
          {field.options.map((o) => (
            <Checkbox key={o.id} label={o.label} checked={chosen.includes(o.id)} disabled={!onAnswer} onChange={(on) => {
              const next = field.options.map((x) => x.id).filter((id) => (id === o.id ? on : chosen.includes(id)));
              onAnswer?.(next.length ? next : null);
            }} />
          ))}
        </div>
      );
    }
    case 'files':
      if (onAnswer) return <AnswerFiles field={field} files={files} onAnswer={onAnswer} />;
      return files.length ? <FileChips files={files} /> : <Placeholder>Pictures or files are added here</Placeholder>;
    case 'signature':
      if (files.length) return <div className="flex items-center gap-3"><FileChips files={files} />{onAnswer && <Button variant="text" size="sm" onClick={() => onAnswer(null)}>Sign Again</Button>}</div>;
      return onAnswer ? <SignaturePad label={field.label} onSigned={(file) => onAnswer([file.id], [file])} /> : <Placeholder>A signature is drawn here</Placeholder>;
  }
}
