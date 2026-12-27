import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Paperclip } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { GUEST_STATUSES, guestComment, guestName, type PublicShare } from '@shared/contracts/share';
import type { WorkOrderStatus } from '@shared/contracts/workorder';
import { api, ApiError, messageOf } from '../../api';
import { formatsOf } from '../../format';
import { Button, IconButton, Input, TextArea } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { Facts, Files, LongText, Pictures, Section } from '../../ui/detail/Detail';
import { Avatar, Badge, ErrorState, Skeleton } from '../../ui/display';
import { FilePicker, UploadContext } from '../../ui/pickers/FilePicker';
import { ProcedureView } from '../../ui/procedure/ProcedureView';
import { useToast } from '../../ui/toast';
import { PRIORITY, PriorityMark, StatusText } from '../../ui/workorder';
import { Attached, useWriting } from '../../ui/writing';
import { cardClass, PublicOwner, PublicPage } from '../portal/PublicPage';
import { StatusChoices } from '../workorders/status';

const NAME = 'hic:guest-name';

/** Asked before anything else, since the people inside should know who they are dealing with. */
function AskName({ given, onGiven }: { given: string; onGiven(name: string): void }) {
  const [name, setName] = useState(given);
  const [error, setError] = useState('');
  return (
    <form noValidate className={cardClass} onSubmit={(e) => {
      e.preventDefault();
      const checked = guestName.safeParse(name);
      if (checked.success) onGiven(checked.data);
      else setError(checked.error.issues[0]!.message);
    }}>
      <h1 className="text-xl font-semibold">A work order was shared with you</h1>
      <Input label="Your Name" autoComplete="name" hint="Shown with anything you write." value={name} onChange={setName} error={error || undefined} />
      <Button type="submit" className="self-end max-sm:w-full">Continue</Button>
    </form>
  );
}

function Write({ token, name, onSent }: { token: string; name: string; onSent(now: PublicShare): void }) {
  const url = `/public/shares/${token}`;
  const toInput = ({ body, fileIds }: { body: string; fileIds: string[] }) => ({ name, body, fileIds });
  const w = useWriting(`shared ${token}`, (input) => api<PublicShare>(`${url}/comments`, { body: toInput(input) }).then(onSent), (input) => guestComment.safeParse(toInput(input)).error?.issues[0]?.message);
  return (
    <div ref={w.box} className="flex flex-col gap-2">
      <TextArea hideLabel label="Write a comment" placeholder="Write a comment…" rows={3} maxLength={5000} value={w.draft.body} onChange={w.type} error={w.error || undefined} />
      <UploadContext value={w.track}>
        {w.attaching && <FilePicker label="Comment files" hideLabel kind="files" uploadTo={`${url}/files`} value={w.draft.files} onChange={w.setFiles} />}
      </UploadContext>
      <div className="flex items-center justify-between">
        <IconButton label="Attach pictures or files" aria-expanded={w.attaching} onClick={w.toggleFiles}><Paperclip size={17} aria-hidden /></IconButton>
        <Button size="sm" pending={w.pending} disabled={w.uploading} onClick={() => void w.send()}>Send</Button>
      </div>
    </div>
  );
}

function Work({ token, share: s, name, onChange, onRename }: { token: string; share: PublicShare; name: string; onChange(now: PublicShare): void; onRename(): void }) {
  const toast = useToast();
  const { day, time, dateTime } = formatsOf(s.organization);
  const [wanted, setWanted] = useState<WorkOrderStatus | null>(null);
  const moment = (date: string | null, clock: string | null) => date && `${day(date)}${clock ? `, ${time(clock)}` : ''}`;
  const due = moment(s.dueDate, s.dueTime);
  const start = moment(s.startDate, s.startTime);
  const status = wanted ?? s.status;
  const setStatus = async (next: WorkOrderStatus) => {
    if (wanted || next === s.status) return;
    setWanted(next);
    try {
      onChange(await api<PublicShare>(`/public/shares/${token}/status`, { body: { name, status: next } }));
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setWanted(null);
    }
  };
  return (
    <article className="rounded-lg border border-line bg-white p-2 sm:p-4">
      <h1 className="sr-only">Shared work order</h1>
      <header className="flex flex-col gap-1 border-b border-line px-2 pt-2 pb-4">
        <h2 className="text-2xl font-bold wrap-anywhere">{s.title}</h2>
        {due && <p className={cx('flex items-center gap-1.5', s.overdue ? 'text-danger' : 'text-muted')}><CalendarDays size={14} aria-hidden />Due by {due}{s.overdue && ' (overdue)'}</p>}
      </header>
      <Section title="Status">
        <StatusText status={status} />
        {s.canUpdate && s.status !== 'done' && <StatusChoices value={status} options={['on_hold', 'in_progress'] satisfies (typeof GUEST_STATUSES)[number][]} onChange={(v) => void setStatus(v)} />}
      </Section>
      <Facts items={[['Work Order ID', `#${s.number}`], ['Priority', s.priority !== 'none' && <Badge icon={<PriorityMark priority={s.priority} />}>{PRIORITY[s.priority].label}</Badge>], ['Start Date', start], ['Location', s.location], ['Asset', s.asset]]} />
      <LongText title="Description" text={s.description} />
      <Pictures pictures={s.pictures} />
      <Files files={s.files} />
      {s.procedure && (
        <Section title={s.procedure.name}>
          <ProcedureView items={s.procedure.items} named={{ files: s.procedure.files, people: [], teams: [], meters: s.procedure.meters }} answers={Object.fromEntries(Object.entries(s.procedure.answers).map(([id, a]) => [id, a.value]))} filesOf={(id) => s.procedure!.answers[id]?.files ?? []} />
        </Section>
      )}
      {(s.canUpdate || s.comments.length > 0) && (
        <Section title="Comments">
          {s.comments.length > 0 && (
            <ol aria-label="Comments" className="flex flex-col gap-5">
              {s.comments.map((c) => (
                <li key={c.id} className="flex gap-3">
                  <Avatar name={c.name} src={null} size={32} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-2"><span className="font-semibold">{c.name}</span>{!c.guest && <Badge>{s.organization.name}</Badge>}<span className="text-[13px] text-muted">{dateTime(c.at)}</span></p>
                    {c.body && <p className="whitespace-pre-line wrap-anywhere">{c.body}</p>}
                    <Attached files={c.files} />
                  </div>
                </li>
              ))}
            </ol>
          )}
          {s.canUpdate && (
            <>
              <p className="text-muted">Writing as {name}. <button type="button" onClick={onRename} className="font-medium text-accent hover:underline">Change</button></p>
              <Write token={token} name={name} onSent={onChange} />
            </>
          )}
        </Section>
      )}
    </article>
  );
}

/** One work order, for someone who was sent its link. Nobody signs in here. */
export function SharedWorkOrder() {
  const token = encodeURIComponent(useParams().token!);
  const client = useQueryClient();
  const [name, setName] = useState(() => localStorage.getItem(NAME) ?? '');
  const [asking, setAsking] = useState(!name);
  const key = ['share', token];
  // Live updates need an account, so this looks again from time to time.
  const { data: share, error, refetch } = useQuery({ queryKey: key, queryFn: () => api<PublicShare>(`/public/shares/${token}`), refetchInterval: 30_000 });
  if (error instanceof ApiError && error.code === 'not_found') {
    return <PublicPage><div className={cardClass}><h1 className="text-xl font-semibold">This work order is not shared any more</h1><p>Ask whoever gave you the link for a new one.</p></div></PublicPage>;
  }
  if (!share) return <PublicPage>{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />}</PublicPage>;
  return (
    <PublicPage>
      <header><PublicOwner colour={share.organization.colour} name={share.organization.name} logo={share.organization.hasLogo ? `/api/v1/public/shares/${token}/logo` : null} /></header>
      {asking ? <AskName given={name} onGiven={(given) => {
        localStorage.setItem(NAME, given);
        setName(given);
        setAsking(false);
      }} /> : <Work token={token} share={share} name={name} onChange={(now) => client.setQueryData(key, now)} onRename={() => setAsking(true)} />}
    </PublicPage>
  );
}
