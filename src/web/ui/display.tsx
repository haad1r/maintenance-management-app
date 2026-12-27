import { CircleAlert, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { messageOf } from '../api';
import { Button } from './controls';
import { cx } from './cx';

export const initials = (name: string, max = 2) => {
  const words = name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w));
  const picked = max === 2 && words.length > 2 ? [words[0]!, words.at(-1)!] : words.slice(0, max);
  return picked.map((w) => [...w][0]!.toUpperCase()).join('');
};

// Written out in full so the style builder can find them.
const COLOUR_CLASS: Record<string, string> = {
  blue: 'text-c-blue bg-t-blue',
  teal: 'text-c-teal bg-t-teal',
  green: 'text-c-green bg-t-green',
  yellow: 'text-c-yellow bg-t-yellow',
  orange: 'text-c-orange bg-t-orange',
  red: 'text-c-red bg-t-red',
  pink: 'text-c-pink bg-t-pink',
  purple: 'text-c-purple bg-t-purple',
  grey: 'text-c-grey bg-t-grey',
};
export const colourClass = (colour: string) => COLOUR_CLASS[colour] ?? COLOUR_CLASS.blue!;
const SOLID_CLASS: Record<string, string> = {
  blue: 'bg-c-blue text-white',
  teal: 'bg-c-teal text-white',
  green: 'bg-c-green text-white',
  yellow: 'bg-c-yellow text-white',
  orange: 'bg-c-orange text-white',
  red: 'bg-c-red text-white',
  pink: 'bg-c-pink text-white',
  purple: 'bg-c-purple text-white',
  grey: 'bg-c-grey text-white',
};
/** Teams are shown in full colour, which tells them apart from people. */
export const solidClass = (colour: string) => SOLID_CLASS[colour] ?? SOLID_CLASS.blue!;
const COLOURS = Object.keys(COLOUR_CLASS);
/** The same person always gets the same colour. */
const colourFor = (name: string) => COLOURS[[...name].reduce((n, c) => (n * 31 + c.codePointAt(0)!) % 9973, 7) % COLOURS.length]!;

/** A person's picture or initials, or a team's when given its colour. */
export function Avatar({ name, src, size = 32, colour }: { name: string; src: string | null; size?: number; colour?: string }) {
  const style = { width: size, height: size, fontSize: size * 0.38 };
  return src ? (
    <img src={src} alt="" style={style} className="shrink-0 rounded-full object-cover" />
  ) : (
    <span aria-hidden style={style} className={cx('inline-flex shrink-0 items-center justify-center rounded-full font-semibold', colour ? solidClass(colour) : colourClass(colourFor(name)))}>
      {initials(name)}
    </span>
  );
}

export function Person({ person, size = 20 }: { person: { name: string; avatarUrl: string | null; active?: boolean }; size?: number }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Avatar name={person.name} src={person.avatarUrl} size={size} />
      <span className="truncate">{person.name}{person.active === false && <span className="text-muted"> (deactivated)</span>}</span>
    </span>
  );
}

/** The square picture or icon at the start of a row. */
export function IconTile({ icon: Icon, text, src, size = 48, colour }: { icon: LucideIcon; /** Shown in place of the icon. */ text?: string; src?: string | null | undefined; size?: number; colour?: string }) {
  const style = { width: size, height: size };
  return src ? (
    <img src={src} alt="" style={style} className="shrink-0 rounded-md object-cover" />
  ) : (
    <span style={style} className={cx('inline-flex shrink-0 items-center justify-center rounded-md border', colour ? cx(colourClass(colour), 'border-current/30') : 'border-tint-line bg-tint text-primary')}>
      {text ? <span aria-hidden className="font-semibold text-ink" style={{ fontSize: size * 0.3 }}>{text}</span> : <Icon size={size * 0.42} aria-hidden />}
    </span>
  );
}

export function Badge({ children, className, icon }: { children: ReactNode; className?: string; icon?: ReactNode }) {
  return <span className={cx('inline-flex h-6 items-center gap-1.5 rounded border border-line bg-white px-1.5 text-[13px] font-medium whitespace-nowrap', className)}>{icon}{children}</span>;
}

export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <span className="inline-flex size-12 items-center justify-center rounded-full border border-tint-line bg-tint text-primary"><Icon size={20} aria-hidden /></span>
      <p className="text-muted">{title}</p>
      {children}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <CircleAlert size={28} className="text-danger" aria-hidden />
      <p>{messageOf(error)}</p>
      {onRetry && <Button variant="outline" onClick={onRetry}>Try Again</Button>}
    </div>
  );
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="flex animate-pulse flex-col gap-4 p-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4">
          <div className="size-12 rounded-md bg-hover" />
          <div className="flex flex-1 flex-col gap-2"><div className="h-3 w-2/3 rounded bg-hover" /><div className="h-3 w-1/3 rounded bg-hover" /></div>
        </div>
      ))}
    </div>
  );
}

export interface Tab<T extends string> {
  value: T;
  label: ReactNode;
}
export function Tabs<T extends string>({ label, tabs, value, onChange, fill = false }: { label: string; tabs: Tab<T>[]; value: T; onChange(v: T): void; fill?: boolean }) {
  const move = (by: number) => {
    const next = tabs[(tabs.findIndex((t) => t.value === value) + by + tabs.length) % tabs.length]!;
    onChange(next.value);
    document.getElementById(`tab-${next.value}`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="flex border-b border-line max-md:overflow-x-auto max-md:overflow-y-hidden" onKeyDown={(e) => {
      if (e.key === 'ArrowRight') move(1);
      if (e.key === 'ArrowLeft') move(-1);
    }}>
      {tabs.map((t) => (
        <button key={t.value} id={`tab-${t.value}`} type="button" role="tab" aria-selected={t.value === value} tabIndex={t.value === value ? 0 : -1} onClick={() => onChange(t.value)}
          className={cx('-mb-px border-b-2 px-8 py-2.5 font-medium max-md:shrink-0 max-md:px-4 max-md:whitespace-nowrap', fill && 'flex-1', t.value === value ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink')}>
          {t.label}
        </button>
      ))}
    </div>
  );
}
