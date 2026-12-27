import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CalendarClock } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Notification, NotificationPage } from '@shared/contracts/notification';
import { quoted, sentence, whoDid } from '@shared/notifications';
import { api, messageOf, refresh } from '../api';
import { useFormat } from '../format';
import { Button } from '../ui/controls';
import { cx } from '../ui/cx';
import { Avatar, ErrorState, Skeleton } from '../ui/display';
import { LoadMore } from '../ui/LoadMore';
import { Popover } from '../ui/overlays';
import { useToast } from '../ui/toast';

function Item({ notice: n, onOpen }: { notice: Notification; onOpen(): void }) {
  const { dateTime } = useFormat();
  const who = n.guest ?? n.actor?.name ?? 'Someone';
  const words = quoted(n);
  return (
    <li>
      <button type="button" onClick={onOpen} className={cx('flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left outline-offset-[-2px] hover:bg-hover', !n.read && 'bg-row')}>
        {n.actor || n.guest ? <Avatar name={who} src={n.actor?.avatarUrl ?? null} size={32} /> : <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-tint text-primary"><CalendarClock size={17} aria-hidden /></span>}
        <span className="min-w-0 flex-1">
          <span className={cx('block wrap-anywhere', !n.read && 'font-medium')}>{sentence({ ...n, who: whoDid(n.guest, n.actor?.name) })}</span>
          {words && <span className="line-clamp-2 wrap-anywhere text-muted">{words}</span>}
          <span className="block text-[13px] text-muted">{dateTime(n.at)}</span>
        </span>
        {!n.read && <span role="img" aria-label="Unread" className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />}
      </button>
    </li>
  );
}

function List({ onClose }: { onClose(): void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const list = useInfiniteQuery({
    queryKey: ['notifications', 'list'],
    queryFn: ({ pageParam }) => api<NotificationPage>(`/notifications?limit=20${pageParam ? `&before=${pageParam}` : ''}`),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.more ? last.items.at(-1)!.seq : undefined),
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const read = (body: { ids?: string[] }) => api('/notifications/read', { method: 'POST', body }).then(() => refresh(client, 'notification')).catch((err: unknown) => toast(messageOf(err), 'error'));
  const open = (n: Notification) => {
    if (!n.read) void read({ ids: [n.id] });
    onClose();
    void navigate(n.path);
  };
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2">
        <h2 className="text-lg font-semibold">Notifications</h2>
        <Button variant="text" size="sm" className="ml-auto" disabled={!items.some((n) => !n.read)} onClick={() => void read({})}>Mark All as Read</Button>
      </div>
      <div className="max-h-[460px] min-h-0 max-md:max-h-none flex-1 overflow-y-auto">
        {!list.data ? (list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : <Skeleton rows={3} />) : items.length ? (
          <ul aria-label="Notifications">{items.map((n) => <Item key={n.id} notice={n} onOpen={() => open(n)} />)}</ul>
        ) : <p className="p-6 text-center text-muted">Nothing yet. You will see here when something needs you.</p>}
        <LoadMore list={list} />
      </div>
      <Link to="/settings/notifications" onClick={onClose} className="shrink-0 border-t border-line px-4 py-2.5 text-center font-medium text-accent hover:bg-hover">Notification Settings</Link>
    </>
  );
}

/** The bell. Its number follows live updates like everything else. */
export function Notifications({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['notifications', 'unread-count'], queryFn: () => api<{ count: number }>('/notifications/unread-count') });
  const unread = data?.count ?? 0;
  return (
    <Popover label="Notifications" open={open} onOpenChange={setOpen} className="w-[400px]" trigger={
      <button type="button" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} title="Notifications" className={cx('relative inline-flex size-8 shrink-0 items-center justify-center rounded text-muted hover:bg-hover', className)}>
        <Bell size={16} aria-hidden />
        {unread > 0 && <span aria-hidden className="absolute top-0 right-0 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">{unread > 99 ? '99+' : unread}</span>}
      </button>
    }>
      <List onClose={() => setOpen(false)} />
    </Popover>
  );
}
