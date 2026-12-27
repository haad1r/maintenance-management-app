import { History } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { ActivityItem } from '@shared/contracts/report';
import { useFormat } from '../../format';
import { Toggle } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { Avatar, EmptyState, ErrorState, Skeleton } from '../../ui/display';
import { FilterBar } from '../../ui/listpage/FilterBar';
import { LoadMore } from '../../ui/LoadMore';
import { usePages } from '../../ui/usePages';
import { Entry } from '../../ui/writing';
import { FILTERS } from '../workorders/config';
import { changeSentences } from '../workorders/sentences';
import { BuildReport } from './BuildReport';
import { ReportPage, useReportFilters } from './common';

const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);

function Line({ item }: { item: ActivityItem }) {
  const format = useFormat();
  if (item.kind === 'comment') return <Entry fixed noun="comment" path="" subject="workorder" author={item.actor} guest={item.guest} at={item.at} text={item.comment} />;
  const name = item.guest ?? item.actor?.name ?? 'The app';
  const completed = item.verb === 'status_changed' && item.changes.status?.to === 'done';
  return (
    <li className="flex gap-3">
      <Avatar name={name} src={item.actor?.avatarUrl ?? null} size={32} />
      <div className="min-w-0 flex-1">
        <p><span className="font-semibold">{name}</span>{item.guest && ' (outside)'} <span className="pl-1 text-[13px] text-muted">{format.dateTime(item.at)}</span></p>
        <div className={cx('text-muted', completed && 'mt-1 rounded bg-ok/8 px-3 py-2.5')}>
          {completed ? <p>Completed the work order.</p> : changeSentences(item, format).map((s) => <p key={s} className="wrap-anywhere">{capital(s)}</p>)}
        </div>
      </div>
    </li>
  );
}

/** Entries next to each other about the same work order stand under one heading. */
function grouped(items: ActivityItem[]): ActivityItem[][] {
  const groups: ActivityItem[][] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last?.[0]!.workOrder.id === item.workOrder.id) last.push(item);
    else groups.push([item]);
  }
  return groups;
}

export function Activity() {
  const state = useReportFilters();
  const { day } = useFormat();
  const [comments, setComments] = useState(true);
  const [updates, setUpdates] = useState(true);
  const search = new URLSearchParams({ comments: comments ? 'yes' : 'no', updates: updates ? 'yes' : 'no' });
  const list = usePages<ActivityItem>(['reports', 'activity', String(search)], `/reports/activity?${search}`, { filter: state.filters }, 25);
  return (
    <ReportPage title="Recent Activity" action={<BuildReport />} filters={<FilterBar defs={FILTERS} state={state} savedPage="reports" />}>
      <div className="flex justify-end gap-8 max-md:flex-wrap max-md:justify-start max-md:gap-x-6 max-md:gap-y-3 border-b border-line pb-4">
        <span className="flex items-center gap-3"><Toggle label="Show Comments" checked={comments} onChange={setComments} /><span aria-hidden>Show Comments</span></span>
        <span className="flex items-center gap-3"><Toggle label="Show All Updates" checked={updates} onChange={setUpdates} /><span aria-hidden>Show All Updates</span></span>
      </div>
      {!list.data ? (list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : <Skeleton />) : !list.items.length ? <EmptyState icon={History} title="Nothing has happened yet" /> : (
        <div className="mt-4 rounded border border-line">
          {grouped(list.items).map((items) => {
            const { id, number, title, dueDate, deleted } = items[0]!.workOrder;
            const name = `#${number} - ${title}${dueDate ? ` - Due ${day(dueDate)}` : ''}`;
            return (
              <section key={items[0]!.id} aria-label={name} className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0">
                <p className="wrap-anywhere">In Work Order {deleted ? <span className="text-muted">{name} (deleted)</span> : <Link to={`/workorders/${id}`} className="text-primary underline">{name}</Link>}</p>
                <ul className="flex flex-col gap-3">{items.map((i) => <Line key={i.id} item={i} />)}</ul>
              </section>
            );
          })}
          <LoadMore list={list} />
        </div>
      )}
    </ReportPage>
  );
}
