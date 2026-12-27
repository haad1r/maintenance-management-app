import { type LucideIcon, Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, IconButton } from '../../ui/controls';
import { Menu } from '../../ui/overlays';

/** One of the three parts of an automation, on the line that runs down the page. */
export function Step({ title, hint, error, add, children }: { title: string; hint: string; error?: string | undefined; add: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="relative flex flex-col gap-4 border-l border-dashed border-faint pb-10 pl-7 max-md:pl-4 last:border-transparent last:pb-0">
      <span aria-hidden className="absolute top-1.5 -left-[5px] size-2.5 rounded-full bg-primary" />
      <div><h2 className="text-lg font-semibold">{title}</h2><p className="text-muted">{hint}</p></div>
      {children}
      {error && <p role="alert" tabIndex={-1} className="text-danger">{error}</p>}
      <div className="-ml-3">{add}</div>
    </section>
  );
}

/** `name` is as in "Trigger 1". */
export function Row({ name, title, icon: Icon, error, onRemove, children }: { name: string; title: string; icon: LucideIcon; error?: string | undefined; onRemove(): void; children: ReactNode }) {
  return (
    <div role="group" aria-label={name} className="rounded border border-line bg-white">
      <header className="flex items-center gap-3 border-b border-line py-2 pr-2 pl-4">
        <Icon size={17} className="text-primary" aria-hidden />
        <h3 className="flex-1 font-semibold">{title}</h3>
        <IconButton label={`Remove ${name}`} onClick={onRemove}><Trash2 size={16} aria-hidden /></IconButton>
      </header>
      <div className="flex flex-col gap-5 p-4">
        {error && <p role="alert" tabIndex={-1} className="text-danger">{error}</p>}
        {children}
      </div>
    </div>
  );
}

export function AddButton<K extends string>({ label, choices, onAdd }: { label: string; choices: { kind: K; label: string; icon: LucideIcon }[]; onAdd(kind: K): void }) {
  const button = { variant: 'text' as const, icon: <Plus size={16} aria-hidden /> };
  const [only] = choices;
  if (choices.length === 1) return <Button {...button} onClick={() => onAdd(only!.kind)}>{label}</Button>;
  return <Menu label={label} align="start" trigger={<Button {...button}>{label}</Button>} items={choices.map((c) => ({ label: c.label, icon: <c.icon size={16} className="text-primary" aria-hidden />, onSelect: () => onAdd(c.kind) }))} />;
}

/** Everything wrong with one row, by the name of the part it is about. The empty name is the row itself. */
export const errorsOf = (errors: Record<string, string>, list: string, n: number): Record<string, string> =>
  Object.fromEntries(Object.entries(errors).flatMap(([k, message]) => (k === `${list}.${n}` ? [['', message]] : k.startsWith(`${list}.${n}.`) ? [[k.split('.')[2]!, message]] : [])));

/** Keeps the fields of a row with it when another one is removed. */
export type Keyed<T> = T & { key: number };
let last = 0;
export const keyed = <T extends object>(value: T): Keyed<T> => ({ ...value, key: ++last });
