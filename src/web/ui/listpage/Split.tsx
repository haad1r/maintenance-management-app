import { ChevronLeft } from 'lucide-react';
import { Link, type To } from 'react-router';
import { cx } from '../cx';

// On a phone a list and the record opened from it take turns. Which one shows follows from the address alone, so the
// phone's own Back button works. `open` says whether a record or form is open. On a desktop none of these do anything.

/** For the page around both. */
export const splitPage = (open: boolean) => (open ? 'max-md:gap-0 max-md:p-0' : 'max-md:gap-3 max-md:p-3');
/** For what stands above both, such as the title and filters, and for the list itself. */
export const listSide = (open: boolean, className?: string) => cx(open && 'max-md:hidden', className);
/** For the list panel, which is as wide as the phone. */
export const listPanel = (open: boolean) => cx('max-md:w-full', open && 'max-md:hidden');
/** For the panel with the record. Put `BackToList` first in it. */
export const detailPanel = (open: boolean) => (open ? 'max-md:flex max-md:flex-col max-md:rounded-none max-md:border-0' : 'max-md:hidden');

/** Leads back to the list. Only on phones. */
export function BackToList({ to, label = 'Back' }: { to: To; label?: string }) {
  return (
    <Link to={to} className="hidden h-11 shrink-0 items-center gap-1 border-b border-line px-2 font-medium text-accent max-md:flex print:hidden">
      <ChevronLeft size={20} aria-hidden />{label}
    </Link>
  );
}
