import { ChevronDown, ChevronRight, CircleHelp, type LucideIcon, PanelLeftClose, PanelLeftOpen, Settings } from 'lucide-react';
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router';
import { ApiError, useIdleWatch, useLiveUpdates, useMe, useMeQuery } from '../api';
import { useBrand } from '../brand';
import { useNoticeLinks } from './useNoticeLinks';
import { IconButton } from '../ui/controls';
import { cx } from '../ui/cx';
import { Avatar, ErrorState, Skeleton } from '../ui/display';
import { useRemembered } from '../ui/remembered';
import { usePhone } from '../ui/usePhone';
import { SessionKeeper } from './SessionKeeper';
import { Logo } from './Logo';
import { Notifications } from './Notifications';
import { navFor } from './nav';
import { EmailProblemBar } from './EmailProblemBar';
import { InstallOffer } from './InstallOffer';
import { BottomBar, TopBar } from './Phone';
import { UnreadBadge } from './UnreadBadge';

const row = 'relative flex h-8 items-center gap-2.5 rounded-md px-2 text-ink hover:bg-hover';

/** A section with pages of its own below it. */
function Branch({ label, icon: Icon, pages }: { label: string; icon: LucideIcon; pages: { label: string; path: string }[] }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useRemembered(`sidebar-${label}`, false);
  // The page being looked at never hides.
  const shown = open || pages.some((p) => pathname.startsWith(p.path));
  const Arrow = shown ? ChevronDown : ChevronRight;
  return (
    <>
      <button type="button" aria-expanded={shown} onClick={() => setOpen(!open)} className={row}>
        <Icon size={15} className="shrink-0 text-muted" aria-hidden />{label}<Arrow size={13} className="text-muted" aria-hidden />
      </button>
      {shown && (
        <div className="ml-[15px] flex flex-col border-l border-line">
          {pages.map((p) => <NavLink key={p.path} to={p.path} className={({ isActive }) => cx(row, 'pl-[17px]', isActive && 'bg-tint hover:bg-tint')}>{p.label}</NavLink>)}
        </div>
      )}
    </>
  );
}

function Sidebar() {
  const me = useMe();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useRemembered('sidebar-collapsed', false);
  const [folded, setFolded] = useRemembered<string[]>('sidebar-folded', []);
  return (
    <aside className={cx('flex h-full shrink-0 flex-col border-r border-line bg-white print:hidden', collapsed ? 'w-14' : 'w-[250px]')}>
      <div className={cx('flex items-center gap-2 border-b border-line', collapsed ? 'flex-col py-2' : 'min-h-12 px-2 py-1.5')}>
        <Logo name={me.organization.name} src={me.organization.logoUrl} />
        {!collapsed && <span className="line-clamp-2 min-w-0 text-sm leading-tight font-semibold wrap-break-word" title={me.organization.name}>{me.organization.name}</span>}
        <Notifications className={collapsed ? '' : 'ml-auto'} />
        <IconButton label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? <PanelLeftOpen size={16} aria-hidden /> : <PanelLeftClose size={16} aria-hidden />}
        </IconButton>
      </div>
      <nav aria-label="Main" className="flex flex-1 flex-col gap-5 overflow-y-auto px-2 py-6">
        {navFor(me).map((group) => {
          const isFolded = folded.includes(group.label) && !collapsed;
          return (
            <div key={group.label} className="flex flex-col">
              {!collapsed && (
                <button type="button" aria-expanded={!isFolded} onClick={() => setFolded(isFolded ? folded.filter((f) => f !== group.label) : [...folded, group.label])}
                  className="mb-2 flex items-center gap-1 self-start rounded px-2 py-0.5 text-[11.5px] text-muted uppercase">
                  {group.label}
                  {isFolded ? <ChevronRight size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
                </button>
              )}
              {!isFolded && group.items.map(({ label, path, also, icon: Icon, inside, unread }) => inside && !collapsed ? (
                <Branch key={label} label={label} icon={Icon} pages={inside} />
              ) : (
                <NavLink key={path} to={path} title={collapsed ? label : undefined} aria-label={collapsed ? label : undefined} className={({ isActive }) => cx(row, collapsed && 'justify-center', (isActive || (also && pathname.startsWith(also)) || inside?.some((i) => pathname.startsWith(i.path))) && 'bg-tint hover:bg-tint')}>
                  <Icon size={15} className="shrink-0 text-muted" aria-hidden />
                  {!collapsed && label}
                  {unread && <UnreadBadge of={unread} className={collapsed ? 'absolute -top-0.5 right-0.5' : 'ml-auto'} />}
                </NavLink>
              ))}
            </div>
          );
        })}
      </nav>
      <NavLink to="/support" aria-label="Support" className={({ isActive }) => cx('flex h-11 items-center gap-2 border-t border-line px-2.5 hover:bg-hover', collapsed && 'justify-center', isActive && 'bg-tint')}>
        <CircleHelp size={14} className="text-muted" aria-hidden />
        {!collapsed && 'Support'}
      </NavLink>
      <Link to="/settings" aria-label={collapsed ? 'Settings' : undefined} className={cx('flex h-[66px] items-center gap-2 border-t border-line px-3 hover:bg-hover', collapsed && 'justify-center')}>
        <Avatar name={me.user.name} src={me.user.image ? `/api/v1/files/${me.user.image}/thumbnail` : null} />
        {!collapsed && (
          <>
            <span className="min-w-0">
              <span className="block truncate font-medium">{me.user.name}</span>
              <span className="flex items-center gap-1 text-[13px] text-muted"><Settings size={12} className="text-primary" aria-hidden />Settings</span>
            </span>
            <ChevronRight size={16} className="ml-auto shrink-0 text-primary" aria-hidden />
          </>
        )}
      </Link>
    </aside>
  );
}

function SignedIn() {
  useLiveUpdates();
  useNoticeLinks();
  const phone = usePhone();
  const { pathname } = useLocation();
  const { organization } = useMe();
  useBrand(organization.colour);
  useIdleWatch(organization.idleMinutes);
  return (
    <div className="flex h-full min-w-[1024px] max-md:min-w-0 max-md:flex-col print:block print:h-auto print:min-w-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3">Skip to content</a>
      {phone ? <TopBar /> : <Sidebar />}
      {phone && !pathname.startsWith('/more') && <InstallOffer />}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col print:block">
        <EmailProblemBar />
        <main id="main" tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-hidden outline-none print:overflow-visible"><Outlet /></main>
      </div>
      {phone && <BottomBar />}
      <SessionKeeper />
    </div>
  );
}

/** The frame around every signed-in page, or with `bare` none, for printing. Sends anyone else to sign in, then back to where they were going. */
export function Shell({ bare = false }: { bare?: boolean }) {
  const me = useMeQuery();
  const { pathname, search } = useLocation();
  // After loading once, a lost session is handled where it happens by SessionKeeper, so that nothing typed is lost.
  if (me.data) return bare ? <Outlet /> : <SignedIn />;
  if (me.error instanceof ApiError && me.error.code === 'unauthenticated') {
    return <Navigate to={`/signin?next=${encodeURIComponent(pathname + search)}`} replace />;
  }
  if (me.error) return <ErrorState error={me.error} onRetry={() => void me.refetch()} />;
  return <Skeleton />;
}
