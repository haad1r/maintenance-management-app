import { ChevronDown, ChevronUp, Clock, Inbox, MailCheck } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Outlet, useMatch, useNavigate } from 'react-router';
import { OpenFirst } from '../../ui/listpage/OpenFirst';
import { BackToList, detailPanel, listPanel } from '../../ui/listpage/Split';
import type { Page } from '@shared/filters';
import type { TodoGroup, TodoGroupKey, WorkOrder } from '@shared/contracts/workorder';
import { api, messageOf, refresh, useCan } from '../../api';
import { useFormat } from '../../format';
import { Button, IconButton } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { Avatar, EmptyState, ErrorState, IconTile, Skeleton, Tabs } from '../../ui/display';
import { PanelRow, panelClass } from '../../ui/listpage/ListPage';
import { SortMenu } from '../../ui/listpage/PageHeader';
import { type ListState, useKeepList } from '../../ui/listpage/state';
import { LoadMore } from '../../ui/LoadMore';
import { useRemembered } from '../../ui/remembered';
import { useToast } from '../../ui/toast';
import { usePages } from '../../ui/usePages';
import { originText, PriorityBadge, StatusText, TitleMarks } from '../../ui/workorder';
import { SORTS, type TodoTab } from './config';
import { StatusMenu } from './status';

const GROUPS: Record<TodoGroupKey, string> = { assigned_to_me: 'Assigned to Me', created_by_me: 'Created by Me', all_open: 'All Open', done: 'Done' };

function useGroup(key: TodoGroupKey, tab: TodoTab, state: ListState) {
  const query = { q: state.q, filter: state.filters, sort: state.sort };
  const read = (answer: unknown): Page<WorkOrder> => (answer as { groups: TodoGroup[] }).groups[0]!;
  const list = usePages<WorkOrder>(['workorders', 'todo', key], `/workorders/todo?tab=${tab}&group=${key}`, query, 25, (key === 'done') === (tab === 'done'), read);
  return { key, ...list };
}
type Group = ReturnType<typeof useGroup>;

export const OverdueBadge = () => <span className="inline-flex h-6 items-center gap-1 rounded bg-danger-tint px-1.5 text-[13px] font-medium text-danger"><Clock size={13} aria-hidden />Overdue</span>;

function Row({ wo, active }: { wo: WorkOrder; active: boolean }) {
  const { dayOf } = useFormat();
  const keep = useKeepList();
  const canChange = useCan('workorder.change_status');
  const owners = [...wo.assignees.map((p) => ({ name: p.name, src: p.avatarUrl })), ...wo.teams.map((t) => ({ name: t.name, src: null, colour: t.colour }))];
  return (
    <li className="relative">
      <PanelRow to={keep(`/workorders/${wo.id}`)} active={active} quiet tall>
        <IconTile icon={Inbox} src={wo.pictures[0]?.thumbnailUrl} />
        <span className="ml-1 flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center gap-1.5">
            <TitleMarks wo={wo} />
            <span className={cx('truncate', wo.unread && 'font-bold')}>{wo.title}</span>
            {wo.unread && <span className="size-3 shrink-0 rounded-full bg-accent"><span className="sr-only">Unread</span></span>}
          </span>
          <span className="truncate text-[13px] text-muted">
            {wo.status === 'done' && wo.completedAt ? `Completed by ${wo.completedBy?.name ?? 'someone'} (${dayOf(wo.completedAt)})` : originText(wo)}
          </span>
          <span className="h-6">{!canChange && <StatusText status={wo.status} size={13} />}</span>
        </span>
        <span className="flex flex-col items-end gap-0.5 self-stretch">
          <span className="flex h-5">
            {owners.slice(0, 3).map((o, i) => <span key={i} title={o.name} className="-ml-1 rounded-full bg-white"><Avatar size={16} {...o} /></span>)}
            {owners.length > 3 && <span className="pl-1 text-[12px] text-muted">+{owners.length - 3}</span>}
          </span>
          <span className="text-[13px] text-muted">#{wo.number}</span>
          <span className="mt-auto flex h-6 gap-1 max-md:absolute max-md:right-4 max-md:bottom-3.5">{wo.overdue && <OverdueBadge />}<PriorityBadge priority={wo.priority} /></span>
        </span>
      </PanelRow>
      {canChange && <StatusMenu wo={wo} className="absolute bottom-3.5 left-[76px] text-[13px]" />}
    </li>
  );
}

/** Says why a list is empty, and how to see more. */
export function NoWork({ state, text }: { state: ListState; text: string }) {
  const navigate = useNavigate();
  const narrowed = !!state.q || state.filters.length > 0;
  return (
    <EmptyState icon={Inbox} title={narrowed ? 'No work orders match your search and filters.' : text}>
      {narrowed && <Button variant="outline" onClick={() => void navigate('/workorders')}>Clear Search and Filters</Button>}
    </EmptyState>
  );
}

export function Todo({ tab, setTab, state }: { tab: TodoTab; setTab(tab: TodoTab): void; state: ListState }) {
  const client = useQueryClient();
  const toast = useToast();
  const markAll = () => api('/workorders/read-all', { method: 'POST' }).then(() => refresh(client, 'workorder'), (err) => toast(messageOf(err), 'error'));
  const keep = useKeepList();
  const atList = useMatch('/workorders') !== null;
  const openId = useMatch('/workorders/:id/*')?.params.id;
  const [folded, setFolded] = useRemembered<string[]>('todo-folded', []);
  const all: Group[] = [useGroup('assigned_to_me', tab, state), useGroup('created_by_me', tab, state), useGroup('all_open', tab, state), useGroup('done', tab, state)];
  const groups = all.filter((g) => (g.key === 'done') === (tab === 'done'));
  const failed = groups.find((g) => g.error && !g.data);
  const ready = groups.every((g) => g.data);
  const filled = groups.filter((g) => g.total > 0);
  const first = filled[0]?.items[0];
  const hasUnread = tab === 'todo' && groups.some((g) => g.items.some((i) => i.unread));

  const body = failed ? <ErrorState error={failed.error} onRetry={() => groups.forEach((g) => void g.refetch())} /> : !ready ? <Skeleton /> : !first ? <NoWork state={state} text={tab === 'done' ? 'Finished work orders appear here.' : 'There is nothing to do.'} /> : (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {filled.map((g) => {
        const isFolded = tab === 'todo' && folded.includes(g.key);
        return (
          <section key={g.key} aria-label={GROUPS[g.key]}>
            {tab === 'todo' && (
              <button type="button" aria-expanded={!isFolded} onClick={() => setFolded(isFolded ? folded.filter((k) => k !== g.key) : [...folded, g.key])} className="flex h-8 w-full items-center gap-3 px-4 text-[13px] font-semibold hover:bg-hover">
                {GROUPS[g.key]} ({g.total}){isFolded ? <ChevronDown size={15} className="text-primary" aria-hidden /> : <ChevronUp size={15} className="text-primary" aria-hidden />}
              </button>
            )}
            {!isFolded && (
              <>
                <ul>{g.items.map((wo) => <Row key={wo.id} wo={wo} active={wo.id === openId} />)}</ul>
                <LoadMore list={g} />
              </>
            )}
          </section>
        );
      })}
    </div>
  );

  return (
    <div className="flex h-full gap-4">
      <section aria-label="Work Orders" className={cx(panelClass, 'flex w-[483px] shrink-0 flex-col', listPanel(!atList))}>
        <Tabs<TodoTab> fill label="Work orders" value={tab} onChange={setTab} tabs={[
          { value: 'todo', label: <span className="inline-flex items-center gap-2">{hasUnread && <span className="size-1.5 rounded-full bg-accent" />}To Do</span> },
          { value: 'done', label: 'Done' },
        ]} />
        <SortMenu sorts={SORTS.filter((s) => (s.value === 'completedAt' ? tab === 'done' : s.value !== 'status'))} value={state.sort} onChange={state.setSort}>
          <IconButton label="Mark all as read" className="ml-auto text-muted" onClick={() => void markAll()}><MailCheck size={17} aria-hidden /></IconButton>
        </SortMenu>
        {body}
      </section>
      <section aria-label="Details" className={cx(panelClass, 'flex-1', detailPanel(!atList))}>
        {!atList && <BackToList to={keep('/workorders')} label="Work Orders" />}
        {/* Opened by the page, not by the person, so it does not count as read. */}
        {atList && ready && first && !groups.some((g) => g.isPlaceholderData) ? <OpenFirst to={keep(`/workorders/${first.id}`)} state={{ auto: true }} /> : <Outlet />}
      </section>
    </div>
  );
}
