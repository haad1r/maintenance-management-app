import { useSyncExternalStore } from 'react';

/** What Chrome and Edge hand over when the app may be installed with one tap. */
type Offer = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

let offer: Offer | null = null;
let justInstalled = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

// Listened for from the start, because the browser offers only once, often before anything is shown.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    offer = e as Offer;
    tell();
  });
  window.addEventListener('appinstalled', () => {
    offer = null;
    justInstalled = true;
    tell();
  });
}

/** For tests. */
export const offerInstall = { reset: () => ((offer = null), (justInstalled = false), tell()) };

/**
 * installed: opened from the home screen already. button: one tap installs it.
 * apple: an iPhone or iPad, where Share has it. menu: the browser's own menu has it, if anywhere.
 */
export type InstallWay = 'installed' | 'button' | 'apple' | 'menu';

const opened = () => typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
const apple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const wayNow = (): InstallWay => (justInstalled || opened() || (navigator as { standalone?: boolean }).standalone ? 'installed' : offer ? 'button' : apple() ? 'apple' : 'menu');

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

export function useInstall() {
  const way = useSyncExternalStore(subscribe, wayNow, () => 'installed' as InstallWay);
  const install = async () => {
    const now = offer;
    if (!now) return;
    await now.prompt();
    await now.userChoice.catch(() => null);
    // Each offer can be used once.
    offer = null;
    tell();
  };
  return { way, install };
}
