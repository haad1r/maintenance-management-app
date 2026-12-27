import { EllipsisVertical, File as FileIcon, Inbox, Link2, type LucideIcon, Pencil } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import type { FileRef, RecordRef } from '@shared/contracts/common';
import type { PersonRef, TeamRef } from '@shared/contracts/people';
import { ApiError, useCan } from '../../api';
import { useFormat } from '../../format';
import { Button, IconButton } from '../controls';
import { cx } from '../cx';
import { Avatar, EmptyState, ErrorState, Person, Skeleton } from '../display';
import { useKeepList } from '../listpage/state';
import { Menu, type MenuItem } from '../overlays';
import { readableSize } from '../pickers/FilePicker';
import { useToast } from '../toast';
import { type Kind, type Prefill, useRecord } from './record';

/** Loads one record, saying so plainly when it is gone. */
export function Loaded<T>({ kind, id, icon, editing = false, children }: { kind: Kind; id: string; icon: LucideIcon; /** Keeps an open form, and what was typed in it, even when its record goes. */ editing?: boolean; children(record: T): ReactNode }) {
  const { data, error, refetch } = useRecord<T>(kind, id);
  const isGone = error instanceof ApiError && (error.code === 'not_found' || error.code === 'invalid');
  if (data && editing) return children(data);
  if (isGone) return <EmptyState icon={icon} title={`This ${kind.name.toLowerCase()} is not available. It may have been deleted, or you may not have access to it.`} />;
  if (data) return children(data);
  return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />;
}

interface DetailProps {
  title: string;
  subtitle?: ReactNode;
  /** The edit page, for those who may. */
  editPath?: string | undefined;
  actions?: ReactNode;
  menu: MenuItem[];
  tabs?: ReactNode;
  newWorkOrder?: Prefill;
  /** Actions that stay in view below the content. */
  footer?: ReactNode;
  children: ReactNode;
}
/** The frame of every record: title, actions, then its content. */
export function Detail({ title, subtitle, editPath, actions, menu, tabs, newWorkOrder, footer, children }: DetailProps) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const toast = useToast();
  const canCreate = useCan('workorder.create');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin + window.location.pathname);
      toast('Link copied');
    } catch {
      toast('The link could not be copied. Copy it from the address bar instead.', 'error');
    }
  };
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className={cx('px-6 pt-4 max-md:px-4 max-md:pt-3', tabs ? 'pb-2' : 'border-b border-line pb-4')}>
        <div className="flex items-center gap-3 max-md:flex-wrap max-md:gap-y-2">
          <div className="min-w-0 flex-1 max-md:basis-56">
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-semibold wrap-anywhere">{title}</h2>
              <IconButton label="Copy link" className="text-accent" onClick={() => void copy()}><Link2 size={17} className="-rotate-45" aria-hidden /></IconButton>
            </div>
            {subtitle}
          </div>
          <div className="contents max-md:ml-auto max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-2">
          {actions}
          {editPath && <Button variant="outline" size="sm" icon={<Pencil size={15} aria-hidden />} onClick={() => void navigate(keep(editPath))}>Edit</Button>}
          {menu.length > 0 && <Menu label="More actions" items={menu} trigger={<IconButton label="More actions"><EllipsisVertical size={19} aria-hidden /></IconButton>} />}
          </div>
        </div>
      </header>
      {tabs}
      <div tabIndex={0} className={cx('relative min-h-0 flex-1 overflow-y-auto px-4 pt-4 max-md:px-2 max-md:pt-2', newWorkOrder && canCreate ? 'pb-24' : 'pb-6')}>{children}</div>
      {footer && <footer className="flex items-center border-t border-line px-4 py-4 max-md:flex-wrap max-md:gap-2 max-md:py-3">{footer}</footer>}
      {newWorkOrder && canCreate && (
        <Button variant="outline" icon={<Inbox size={17} aria-hidden />} onClick={() => void navigate('/workorders/create', { state: newWorkOrder })} className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full shadow-lg max-md:bottom-4">
          Use in New Work Order
        </Button>
      )}
    </div>
  );
}

export function Section({ title, side, children }: { title?: string; side?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b border-line px-2 py-6 last:border-b-0">
      {title && <div className="flex items-center justify-between gap-3 max-md:flex-wrap"><h3 className="font-semibold">{title}</h3>{side}</div>}
      {children}
    </section>
  );
}

/** Labelled values side by side. Empty ones are left out. */
export function Facts({ items }: { items: [label: string, value: ReactNode][] }) {
  const shown = items.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false);
  if (!shown.length) return null;
  return (
    <Section>
      <dl className="grid grid-cols-2 gap-x-8 gap-y-6 max-md:grid-cols-1 max-md:gap-y-4">
        {shown.map(([label, value]) => <div key={label} className="min-w-0"><dt className="pb-1 font-semibold">{label}</dt><dd className="wrap-anywhere whitespace-pre-line">{value}</dd></div>)}
      </dl>
    </Section>
  );
}

export function LongText({ title, text }: { title: string; text: string }) {
  return text ? <Section title={title}><p className="whitespace-pre-line wrap-anywhere">{text}</p></Section> : null;
}

/** Related records. Deleted ones keep their name but lead nowhere. */
export const refLinks = (path: string, refs: RecordRef[]) =>
  refs.length > 0 && (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {refs.map((r) => (r.deleted ? <span key={r.id} className="text-muted">{r.name} (deleted)</span> : <Link key={r.id} to={`${path}/${r.id}`} className="text-accent hover:underline">{r.name}</Link>))}
    </span>
  );
export const teamList = (teams: TeamRef[]) =>
  teams.length > 0 && <span className="flex flex-wrap gap-3">{teams.map((t) => <span key={t.id} className="inline-flex items-center gap-1.5"><Avatar name={t.name} src={null} colour={t.colour} size={20} />{t.name}</span>)}</span>;

export function Pictures({ pictures }: { pictures: FileRef[] }) {
  if (!pictures.length) return null;
  return (
    <Section title="Pictures">
      <ul className="flex flex-wrap gap-3">
        {pictures.map((p) => <li key={p.id}><a href={p.url} target="_blank" rel="noreferrer"><img src={p.thumbnailUrl ?? p.url} alt={p.name} className="size-28 rounded border border-line object-cover" /></a></li>)}
      </ul>
    </Section>
  );
}
export function Files({ files }: { files: FileRef[] }) {
  if (!files.length) return null;
  return (
    <Section title="Files">
      <ul className="flex flex-col gap-2">
        {files.map((f) => (
          <li key={f.id}>
            <a href={f.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded border border-line px-3 py-2.5 hover:bg-hover">
              <FileIcon size={16} className="shrink-0 text-primary" aria-hidden /><span className="truncate">{f.name}</span><span className="text-muted">{readableSize(f.size)}</span>
            </a>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function CodeLabel({ code }: { code: string | null }) {
  if (!code) return null;
  const src = `/api/v1/codes/${encodeURIComponent(code)}/label`;
  return (
    <Section title="QR Code/Barcode">
      <div className="flex flex-wrap items-center gap-5">
        <img src={src} alt={`QR code ${code}`} className="size-32 rounded border border-line" />
        <div className="flex flex-col gap-1"><span>{code}</span><a href={src} target="_blank" rel="noreferrer" className="text-accent hover:underline">Open to Print</a></div>
      </div>
    </Section>
  );
}

export function CreatedBy({ record }: { record: { createdBy: PersonRef | null; createdAt: string | Date; updatedAt: string | Date } }) {
  const { dateTime } = useFormat();
  const changed = new Date(record.updatedAt).getTime() - new Date(record.createdAt).getTime() > 1000;
  return (
    <Section>
      <p className="flex flex-wrap items-center gap-1">Created {record.createdBy && <>By <Person person={record.createdBy} size={16} /></>} on {dateTime(record.createdAt)}</p>
      {changed && <p className="pt-2">Last updated on {dateTime(record.updatedAt)}</p>}
    </Section>
  );
}

/** A day in a table cell. */
export function OnDay({ at }: { at: string | Date }) {
  return <>{useFormat().dayOf(at)}</>;
}
