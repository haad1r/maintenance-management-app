import { useSyncExternalStore } from 'react';

/** Narrower than Tailwind's `md`, so that this and the styles always agree. */
const query = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 767.98px)') : null);

function subscribe(changed: () => void) {
  const media = query();
  media?.addEventListener('change', changed);
  return () => media?.removeEventListener('change', changed);
}

/** Whether to show the layout for phones. For what styles alone cannot do. */
export const usePhone = (): boolean => useSyncExternalStore(subscribe, () => query()?.matches ?? false, () => false);
