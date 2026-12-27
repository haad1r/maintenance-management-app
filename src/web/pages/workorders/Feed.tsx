import { useQueryClient } from '@tanstack/react-query';
import { Share2 } from 'lucide-react';
import { useEffect } from 'react';
import type { ChangeEntry, CommentEntry, FeedEntry } from '@shared/contracts/comment';
import type { WorkOrder } from '@shared/contracts/workorder';
import { api, useCan } from '../../api';
import { useFormat } from '../../format';
import { Button } from '../../ui/controls';
import { Section } from '../../ui/detail/Detail';
import { useMay } from '../../ui/detail/record';
import { Avatar, Badge, ErrorState, Skeleton } from '../../ui/display';
import { usePages } from '../../ui/usePages';
import { Entry, useVisible } from '../../ui/writing';
import { Composer } from './Composer';
import { changeSentences } from './sentences';

const Comment = ({ entry: { comment, actor, guest, at }, removable }: { entry: CommentEntry; /** Whether this person may take away what outsiders wrote. */ removable: boolean }) => (
  <Entry noun="comment" path={`/comments/${comment.id}`} subject="workorder" author={actor} guest={guest} removable={!!guest && removable} at={at} text={comment} className="py-3"
    tag={guest ? <Badge>Outside</Badge> : comment.shared && <Badge icon={<Share2 size={12} aria-hidden />}>Shown outside</Badge>} />
);
/** What an automation or a schedule did has nobody's name. */
const nameOf = (e: FeedEntry) => e.guest ?? e.actor?.name ?? 'The app';

type Line = ChangeEntry & { fields?: string[] };

/** Filling in a procedure saves every field by itself, which one line can say. */
function gathered<E extends FeedEntry>(entries: E[]): (E & { fields?: string[] })[] {
  const lines: (E & { fields?: string[] })[] = [];
  for (const e of entries) {
    const field = e.kind === 'change' && e.verb === 'answered' ? String(e.changes.field?.to) : null;
    const last = lines.at(-1);
    if (field === null) lines.push(e);
    else if (last?.fields && nameOf(last) === nameOf(e) && last.actor?.id === e.actor?.id) lines[lines.length - 1] = { ...e, fields: [...new Set([...last.fields, field])] };
    else lines.push({ ...e, fields: [field] });
  }
  return lines;
}

function Change({ entry }: { entry: Line }) {
  const format = useFormat();
  const sentences = entry.fields && entry.fields.length > 1 ? [`filled in ${entry.fields.length} fields of the procedure`] : changeSentences(entry, format);
  return (
    <li className="flex gap-3 py-1.5 text-[13px] text-muted">
      <span className="flex w-8 justify-center pt-0.5"><Avatar name={nameOf(entry)} src={entry.actor?.avatarUrl ?? null} size={16} /></span>
      <div className="min-w-0 flex-1">
        {sentences.map((s) => <p key={s} className="wrap-anywhere"><span className="font-medium text-ink">{nameOf(entry)}</span>{entry.guest && ' (outside)'} <span>{s}</span></p>)}
      </div>
      <span className="shrink-0">{format.dateTime(entry.at)}</span>
    </li>
  );
}

/** Comments and changes in order, newest last. While `counts`, what is on screen is marked as read. */
export function Feed({ wo, counts }: { wo: WorkOrder; counts: boolean }) {
  const client = useQueryClient();
  const canComment = useCan('comment.create');
  const mayEdit = useMay()('workorder', 'edit', wo);
  const visible = useVisible();
  const list = usePages<FeedEntry & { id: string }>(['workorders', 'feed', wo.id], `/workorders/${wo.id}/feed`, {}, 25, true, (answer) => {
    const page = answer as { items: FeedEntry[]; total: number };
    return { total: page.total, items: page.items.map((e) => ({ ...e, id: String(e.seq) })) };
  });
  const newest = list.data ? (list.items[0]?.seq ?? 0) : null;
  useEffect(() => {
    if (!counts || !visible || newest === null) return;
    api(`/workorders/${wo.id}/read`, { method: 'POST', body: { seq: newest } })
      // Only the badge and the bold rows can change.
      .then(() => client.invalidateQueries({ queryKey: ['workorders'], predicate: (q) => q.queryKey[1] !== 'feed' && q.queryKey[1] !== 'history' }))
      .catch(() => {}); // Still unread, so the next visit tries again.
  }, [client, counts, newest, visible, wo.id]);

  return (
    <Section title="Comments">
      {list.error && !list.data ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : !list.data ? <Skeleton rows={2} /> : (
        <div>
          {list.hasNextPage && <Button variant="text" size="sm" pending={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show Earlier</Button>}
          <ol aria-label="Comments and changes">
            {gathered([...list.items].reverse()).map((e) => (e.kind === 'comment' ? <Comment key={e.id} entry={e} removable={mayEdit} /> : <Change key={e.id} entry={e} />))}
          </ol>
        </div>
      )}
      {canComment && <Composer key={wo.id} workorderId={wo.id} shared={wo.shared} />}
    </Section>
  );
}
