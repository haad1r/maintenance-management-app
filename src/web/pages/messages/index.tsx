import { BellOff, MessagesSquare, Plus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, Outlet, type RouteObject, useLocation } from 'react-router';
import { OpenFirst } from '../../ui/listpage/OpenFirst';
import { detailPanel, listPanel, listSide, splitPage } from '../../ui/listpage/Split';
import type { Conversation, ThreadSummary } from '@shared/contracts/message';
import { useMe } from '../../api';
import { useFormat } from '../../format';
import { Allowed } from '../../shell/Allowed';
import { Button } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { Avatar, EmptyState, ErrorState, Skeleton } from '../../ui/display';
import { panelClass } from '../../ui/listpage/ListPage';
import { ConversationPage, ThreadPage } from './Conversation';
import { ConversationAvatar, textOf, useConversations, useJoined, useThreads } from './data';
import { MessageSearch, NewMessage } from './Search';

const THREADS = '/messages/threads';

const Count = ({ n }: { n: number }) => n > 0 && <span role="img" aria-label={`${n} unread`} className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-sm bg-primary px-1 text-[11px] font-semibold text-white">{n > 99 ? '99+' : n}</span>;

function Row({ to, mark, title, at, unread, muted = false, children }: { to: string; mark: ReactNode; title: string; at: string | Date | null; unread: number; muted?: boolean; children: ReactNode }) {
  const { dayOf } = useFormat();
  const isOpen = useLocation().pathname === to;
  return (
    <li>
      <Link to={to} aria-current={isOpen ? 'true' : undefined} className={cx('flex min-h-[72px] items-center gap-2 border-b border-l-4 border-b-line py-2 pr-4 pl-3 outline-offset-[-2px]', isOpen ? 'border-l-primary bg-row' : 'border-l-transparent hover:bg-row')}>
        {mark}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-baseline gap-2">
            <span className={cx('truncate', unread > 0 && 'font-semibold')}>{title}</span>
            {at && <span className="ml-auto shrink-0 text-[11.5px] text-muted">{dayOf(at)}</span>}
          </span>
          <span className={cx('flex items-center gap-2', unread > 0 ? 'font-medium' : 'text-muted')}>
            <span className="min-w-0 flex-1 truncate">{children}</span>
            {muted && <BellOff size={13} className="shrink-0 text-muted" role="img" aria-label="Muted" />}
            <Count n={unread} />
          </span>
        </span>
      </Link>
    </li>
  );
}

function usePreview() {
  const me = useMe().user.id;
  const joined = useJoined();
  return ({ last, kind }: Conversation) => {
    if (!last) return 'No messages yet';
    const who = last.author?.id === me ? 'You' : (last.author?.name ?? 'Someone');
    if (last.kind === 'joined') return `${who} joined ${joined(kind)}`;
    return kind === 'direct' && who !== 'You' ? textOf(last) : `${who}: ${textOf(last)}`;
  };
}

function ConversationList() {
  const list = useConversations();
  const preview = usePreview();
  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data) return <Skeleton />;
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto">
      {!list.data.length && <li className="p-4 text-muted md:hidden">Start a conversation with New Message.</li>}
      {list.data.map((c) => <Row key={c.id} to={`/messages/${c.id}`} mark={<ConversationAvatar conversation={c} size={54} />} title={c.name} at={c.last?.at ?? null} unread={c.unread} muted={c.muted}>{preview(c)}</Row>)}
    </ul>
  );
}

function ThreadList() {
  const list = useThreads();
  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data) return <Skeleton />;
  if (!list.data.length) return <p className="p-4 text-muted">Threads you take part in appear here.</p>;
  const row = ({ message: m, conversation, unread }: ThreadSummary) => {
    const name = m.author?.name ?? 'Someone';
    return (
      <Row key={m.id} to={`${THREADS}/${m.id}`} mark={<Avatar name={name} src={m.author?.avatarUrl ?? null} size={54} />} title={`${name} in ${conversation.name}`} at={m.replies.lastAt} unread={unread}>
        {textOf(m)} · {m.replies.count} {m.replies.count === 1 ? 'reply' : 'replies'}
      </Row>
    );
  };
  return <ul className="min-h-0 flex-1 overflow-y-auto">{list.data.map(row)}</ul>;
}

function MessagesPage() {
  const { pathname } = useLocation();
  const inThreads = pathname.startsWith(THREADS);
  const isOpen = ![THREADS, '/messages'].includes(pathname.replace(/\/$/, ''));
  const [creating, setCreating] = useState(false);
  const unreadThreads = (useThreads().data ?? []).reduce((sum, t) => sum + t.unread, 0);
  const tab = (to: string, label: string, isOpen: boolean, unread = 0) => (
    <Link to={to} aria-current={isOpen ? 'page' : undefined} className={cx('-mb-px flex h-[37px] flex-1 items-center justify-center gap-2 border-b-2 font-medium outline-offset-[-2px]', isOpen ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-ink')}>
      {label}<Count n={unread} />
    </Link>
  );
  return (
    <div className={cx('flex h-full flex-col gap-4 p-4', splitPage(isOpen))}>
      <div className={listSide(isOpen, 'flex items-center gap-5 max-md:flex-wrap max-md:gap-3')}>
        <h1 className="text-[32px] leading-10 font-bold">Messages</h1>
        <div className="ml-auto flex min-w-0 items-center gap-4 max-md:contents">
          <MessageSearch />
          <Button className="max-md:ml-auto" icon={<Plus size={17} aria-hidden />} onClick={() => setCreating(true)}>New Message</Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 gap-2">
        <section aria-label={inThreads ? 'Threads' : 'Conversations'} className={cx(panelClass, 'flex w-[403px] shrink-0 flex-col', listPanel(isOpen))}>
          <nav aria-label="Kinds of messages" className="flex shrink-0 border-b border-line">
            {tab('/messages', 'Messages', !inThreads)}
            {tab(THREADS, 'Threads', inThreads, unreadThreads)}
          </nav>
          {inThreads ? <ThreadList /> : <ConversationList />}
        </section>
        <section aria-label="Details" className={cx(panelClass, 'min-w-0 flex-1', detailPanel(isOpen))}><Outlet /></section>
      </div>
      {creating && <NewMessage onClose={() => setCreating(false)} />}
    </div>
  );
}

/** Opens the newest one, so there is always something to read. */
function Newest() {
  const [first] = useConversations().data ?? [];
  return first ? <OpenFirst to={`/messages/${first.id}`} /> : <EmptyState icon={MessagesSquare} title="Start a conversation with New Message." />;
}
function NewestThread() {
  const [first] = useThreads().data ?? [];
  return first ? <OpenFirst to={`${THREADS}/${first.message.id}`} /> : <EmptyState icon={MessagesSquare} title="Replies to a message are kept together in a thread." />;
}

export const messageRoutes: RouteObject = {
  path: '/messages',
  element: <Allowed needs="message.use"><MessagesPage /></Allowed>,
  children: [
    { index: true, element: <Newest /> },
    { path: 'threads', element: <NewestThread /> },
    { path: 'threads/:id', element: <ThreadPage /> },
    { path: ':id', element: <ConversationPage /> },
  ],
};
