import { ChevronRight, CircleHelp, Ellipsis, type LucideIcon, Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useMe } from '../api';
import { cx } from '../ui/cx';
import { Avatar } from '../ui/display';
import { InstallOffer } from './InstallOffer';
import { Logo } from './Logo';
import { navFor } from './nav';
import { Notifications } from './Notifications';
import { UnreadBadge } from './UnreadBadge';

/** Always within reach of a thumb. Everything else is behind More. */
const NEAR = ['/workorders', '/requests', '/messages'];

export function TopBar() {
  const { organization } = useMe();
  return (
    <header className="flex shrink-0 items-center gap-2 border-b border-line bg-white px-3 pt-[env(safe-area-inset-top)] print:hidden">
      <Link to="/" className="flex h-12 min-w-0 items-center gap-2">
        <Logo name={organization.name} src={organization.logoUrl} size={28} />
        <span className="truncate font-semibold">{organization.name}<span className="sr-only">, start page</span></span>
      </Link>
      <Notifications className="ml-auto size-10!" />
    </header>
  );
}

export function BottomBar() {
  const me = useMe();
  const { pathname } = useLocation();
  const all = navFor(me).flatMap((g) => g.items);
  const near = NEAR.flatMap((path) => all.filter((i) => i.path === path));
  const isAt = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  const tab = (path: string, label: string, Icon: LucideIcon, here: boolean, badge?: ReactNode) => (
    <Link key={path} to={path} aria-current={here ? 'page' : undefined} className={cx('relative flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[12px] font-medium outline-offset-[-2px]', here ? 'text-primary' : 'text-muted')}>
      <span className="relative"><Icon size={21} aria-hidden />{badge}</span>
      <span className="max-w-full truncate px-1">{label}</span>
    </Link>
  );
  return (
    <nav aria-label="Main" className="flex shrink-0 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] print:hidden">
      {near.map((i) => tab(i.path, i.label, i.icon, isAt(i.path), i.unread && <UnreadBadge of={i.unread} className="absolute -top-1.5 left-3.5" />))}
      {tab('/more', 'More', Ellipsis, !near.some((i) => isAt(i.path)))}
    </nav>
  );
}

const entry = 'flex min-h-12 items-center gap-3 border-b border-line px-4 py-2 last:border-b-0 hover:bg-hover';

/** Every section on one page, where a desktop has its sidebar. */
export function More() {
  const me = useMe();
  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto bg-canvas p-3 pb-8">
      <h1 className="text-2xl font-bold">More</h1>
      <InstallOffer always />
      <Link to="/settings" className="flex min-h-16 items-center gap-3 rounded border border-line bg-white px-4 hover:bg-hover">
        <Avatar name={me.user.name} src={me.user.image ? `/api/v1/files/${me.user.image}/thumbnail` : null} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{me.user.name}</span>
          <span className="flex items-center gap-1 text-muted"><Settings size={13} aria-hidden />Settings</span>
        </span>
        <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden />
      </Link>
      <nav aria-label="All sections" className="flex flex-col gap-5">
        {navFor(me).map((group) => (
          <section key={group.label} aria-label={group.label} className="flex flex-col gap-2">
            <h2 className="px-1 text-[13px] font-medium text-muted uppercase">{group.label}</h2>
            <div className="rounded border border-line bg-white">
              {group.items.map(({ label, path, icon: Icon, inside, unread }) => (inside ? (
                <div key={label} className="border-b border-line last:border-b-0">
                  <p className="flex min-h-11 items-center gap-3 px-4 pt-1 font-medium"><Icon size={18} className="shrink-0 text-muted" aria-hidden />{label}</p>
                  {inside.map((p) => <Link key={p.path} to={p.path} className="flex min-h-11 items-center pr-4 pl-[46px] hover:bg-hover">{p.label}<ChevronRight size={16} className="ml-auto text-muted" aria-hidden /></Link>)}
                </div>
              ) : (
                <Link key={path} to={path} className={entry}>
                  <Icon size={18} className="shrink-0 text-muted" aria-hidden />{label}
                  {unread && <UnreadBadge of={unread} />}
                  <ChevronRight size={16} className="ml-auto shrink-0 text-muted" aria-hidden />
                </Link>
              )))}
            </div>
          </section>
        ))}
        <Link to="/support" className="flex min-h-12 items-center gap-3 rounded border border-line bg-white px-4 hover:bg-hover">
          <CircleHelp size={18} className="text-muted" aria-hidden />Support<ChevronRight size={16} className="ml-auto text-muted" aria-hidden />
        </Link>
      </nav>
    </div>
  );
}
