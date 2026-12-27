import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { RadioGroup } from 'radix-ui';
import { useId, useState } from 'react';
import { COLOURS } from '@shared/contracts/people';
import { api, messageOf } from '../../api';
import { Button, IconButton, Input } from '../controls';
import { ScanButton } from '../Scanner';
import { useToast } from '../toast';

export type ChoiceKind = 'asset_types' | 'vendor_types' | 'manufacturers' | 'downtime_reasons' | 'part_types' | 'part_areas' | 'meter_units';
const choicesQuery = (kind: ChoiceKind) => ({ queryKey: ['choices', kind], queryFn: () => api<{ items: string[] }>(`/choices/${kind}`) });

/** Free text that offers what was typed before. */
export function SuggestInput({ kind, common = [], ...input }: { kind: ChoiceKind; /** Offered as well. */ common?: string[]; required?: boolean; label: string; value: string; onChange(v: string): void; error?: string | undefined; placeholder?: string }) {
  const id = useId();
  const { data } = useQuery(choicesQuery(kind));
  return (
    <>
      <Input {...input} list={id} maxLength={200} />
      <datalist id={id}>{[...new Set([...(data?.items ?? []), ...common])].map((v) => <option key={v} value={v} />)}</datalist>
    </>
  );
}

/** Several short labels, typed or chosen from those in use. */
export function TypesInput({ label, kind, value, onChange, error }: { label: string; kind: ChoiceKind; value: string[]; onChange(v: string[]): void; error?: string | undefined }) {
  const id = useId();
  const [text, setText] = useState('');
  const { data } = useQuery(choicesQuery(kind));
  const offered = data?.items.filter((v) => !value.includes(v)) ?? [];
  const add = (entry: string) => {
    const added = entry.split(',').map((t) => t.trim()).filter(Boolean);
    if (added.length) onChange([...new Set([...value, ...added])]);
    setText('');
  };
  return (
    <div className="flex flex-col gap-2">
      <Input label={label} list={id} maxLength={60} placeholder="Start typing…" value={text} error={error}
        // Choosing a suggestion fills in the whole word at once.
        onChange={(v) => (v.includes(',') || (offered.includes(v) && v.length - text.length > 1) ? add(v) : setText(v))}
        onBlur={() => add(text)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          add(text);
        }} />
      <datalist id={id}>{offered.map((v) => <option key={v} value={v} />)}</datalist>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {value.map((v) => <li key={v} className="inline-flex items-center rounded border border-line pl-2">{v}<IconButton label={`Remove ${v}`} className="size-7" onClick={() => onChange(value.filter((x) => x !== v))}><X size={13} aria-hidden /></IconButton></li>)}
        </ul>
      )}
    </div>
  );
}

export function CodeField({ value, onChange, error }: { value: string; onChange(v: string): void; error?: string | undefined }) {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const generate = async () => {
    setPending(true);
    try {
      onChange((await api<{ code: string }>('/codes', { method: 'POST' })).code);
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="relative">
      <Input label="QR Code/Barcode" placeholder="Enter or scan a code" maxLength={80} value={value} onChange={onChange} error={error} />
      <div className="absolute -top-1.5 right-0 flex">
        <ScanButton onCode={onChange} />
        <Button variant="text" size="sm" pending={pending} onClick={() => void generate()}>Generate Code</Button>
      </div>
    </div>
  );
}

export function ColourPicker({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="font-semibold">{label}</span>
      <RadioGroup.Root aria-label={label} value={value} onValueChange={onChange} className="flex gap-4 max-md:flex-wrap">
        {COLOURS.map((c) => (
          <RadioGroup.Item key={c} value={c} aria-label={c} title={c} className="flex size-6 items-center justify-center rounded-full max-md:size-9" style={{ background: `var(--color-c-${c})` }}>
            <RadioGroup.Indicator className="size-2 rounded-full bg-white" />
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </div>
  );
}
