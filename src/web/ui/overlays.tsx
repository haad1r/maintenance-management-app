import { ChevronDown, X } from 'lucide-react';
import { Dialog as RDialog, DropdownMenu, Popover as RPopover } from 'radix-ui';
import { type ReactNode, useRef } from 'react';
import { Button, IconButton, type ButtonProps } from './controls';
import { cx } from './cx';

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  selected?: boolean;
  onSelect(): void;
}

export function Menu({ label, items, trigger, align = 'end' }: { label: string; items: MenuItem[]; trigger: ReactNode; align?: 'start' | 'end' }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content aria-label={label} align={align} sideOffset={4} className="z-50 min-w-48 rounded border border-line bg-white py-1 shadow-lg max-md:max-h-(--radix-dropdown-menu-content-available-height) max-md:max-w-[calc(100vw-16px)] max-md:overflow-y-auto">
          {items.map((i) => (
            <DropdownMenu.Item key={i.label} onSelect={i.onSelect} className={cx('flex items-center gap-2 px-4 py-2 outline-none data-highlighted:bg-tint max-md:min-h-11', i.danger && 'text-danger', i.selected && 'font-semibold text-primary')}>
              {i.icon}
              {i.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A main action with more choices beside it. */
export function SplitButton({ items, menuLabel, children, ...button }: ButtonProps & { items: MenuItem[]; menuLabel: string }) {
  if (!items.length) return <Button {...button}>{children}</Button>;
  return (
    <span className="inline-flex">
      <Button {...button} className="rounded-r-none">{children}</Button>
      <Menu label={menuLabel} items={items} trigger={
        <button type="button" aria-label={menuLabel} className="inline-flex h-10 w-10 items-center justify-center rounded-r border-l border-white/60 bg-primary text-white hover:bg-primary-dark">
          <ChevronDown size={16} aria-hidden />
        </button>
      } />
    </span>
  );
}

/** What has focus now. A menu disappears once used, so its button stands in for it. */
function focusTarget(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  const menuButton = active?.closest('[role="menu"]')?.getAttribute('aria-labelledby');
  return menuButton ? document.getElementById(menuButton) : active;
}

export function Dialog({ open, onClose, title, description, children, footer, wide = false, covering = false }: { open: boolean; onClose(): void; title: string; description?: ReactNode; children?: ReactNode; footer?: ReactNode; wide?: boolean; /** Hides everything behind it, and stays until it is answered. */ covering?: boolean }) {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <RDialog.Root open={open} onOpenChange={(o) => !o && !covering && onClose()}>
      <RDialog.Portal>
        <RDialog.Overlay className={cx('fixed inset-0', covering ? 'z-[70] bg-canvas' : 'z-40 bg-ink/50')} />
        <RDialog.Content
          onOpenAutoFocus={() => (opener.current = focusTarget())}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus();
          }}
          {...(description ? {} : { 'aria-describedby': undefined })} className={cx('fixed top-1/2 left-1/2 flex', covering ? 'z-[70]' : 'z-40', 'flex max-h-[90vh] w-[92vw] -translate-1/2 flex-col rounded-lg bg-white shadow-xl max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:max-h-[92dvh] max-md:w-full max-md:max-w-none max-md:translate-none max-md:rounded-b-none max-md:pb-[env(safe-area-inset-bottom)]', wide ? 'max-w-3xl' : 'max-w-md')}>
          <div className="flex items-start justify-between gap-4 px-6 pt-5 max-md:px-4 max-md:pt-3">
            <RDialog.Title className="text-lg font-semibold max-md:pt-1.5 max-md:wrap-anywhere">{title}</RDialog.Title>
            {!covering && <RDialog.Close asChild><IconButton label="Close"><X size={18} aria-hidden /></IconButton></RDialog.Close>}
          </div>
          <div className="flex flex-col gap-4 overflow-auto px-6 py-4 max-md:px-4">
            {description && <RDialog.Description>{description}</RDialog.Description>}
            {children}
          </div>
          {footer && <div className="flex justify-end gap-3 border-t border-line px-6 py-4 max-md:flex-wrap max-md:gap-2 max-md:px-4 max-md:py-3">{footer}</div>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

export function Popover({ trigger, children, open, onOpenChange, onCloseAutoFocus, label, align = 'start', className }: { onCloseAutoFocus?: (e: Event) => void; trigger: ReactNode; children: ReactNode; open: boolean; onOpenChange(o: boolean): void; label: string; align?: 'start' | 'end'; className?: string }) {
  return (
    <RPopover.Root open={open} onOpenChange={onOpenChange}>
      <RPopover.Trigger asChild>{trigger}</RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})} aria-label={label} align={align} sideOffset={6} collisionPadding={12} className={cx('z-50 flex max-h-(--radix-popover-content-available-height) flex-col rounded border border-line bg-white shadow-lg max-md:max-w-[calc(100vw-24px)]', className ?? 'w-72')}>
          {children}
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}
