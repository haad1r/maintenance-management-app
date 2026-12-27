import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router';
import { cx } from './cx';
import { usePhone } from './usePhone';

/** Tabs that are pages of their own, so each can be linked to. */
export function LinkTabs({ label, tabs, fill = false, tall = false, shaded = false }: { label: string; tabs: { to: string; label: string }[]; fill?: boolean; tall?: boolean; /** Sets the open tab on a pale background. */ shaded?: boolean }) {
  const bar = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const phone = usePhone();
  // The open tab may be out of sight where the tabs scroll.
  useEffect(() => {
    if (phone) bar.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [phone, pathname]);
  return (
    <nav ref={bar} aria-label={label} className="flex shrink-0 border-b border-line max-md:overflow-x-auto max-md:overflow-y-hidden">
      {tabs.map((t) => (
        <NavLink key={t.to} to={t.to} className={({ isActive }) => cx('-mb-px border-b-2 text-center font-medium max-md:w-auto max-md:shrink-0 max-md:grow max-md:basis-auto max-md:px-4 max-md:py-3 max-md:whitespace-nowrap', tall ? 'py-4' : 'py-3', shaded && isActive && 'bg-canvas', fill ? 'flex-1' : 'w-[200px]', isActive ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-ink')}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}
