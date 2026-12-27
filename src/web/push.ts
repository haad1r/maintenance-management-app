import type { PushState } from '@shared/contracts/push';
import { api } from './api';

/** Who switched notices on here, so that the next person to sign in does not get them unasked. */
const OWNER = 'push-owner';

export type PushSupport = 'ready' | 'insecure' | 'install-first' | 'none';
export function pushSupport(): PushSupport {
  if (!window.isSecureContext) return 'insecure';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ready';
  // An iPhone or iPad offers it only to apps on the home screen.
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'install-first' : 'none';
}

const bytes = (base64url: string) => Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const same = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);
const current = async () => (pushSupport() === 'ready' ? ((await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null) : null);

async function save(publicKey: string): Promise<PushState> {
  const { pushManager } = await navigator.serviceWorker.ready;
  const key = bytes(publicKey);
  let subscription = await pushManager.getSubscription();
  // Made for another server, or before its keys changed.
  if (subscription && !same(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = subscription.toJSON();
  return api<PushState>('/push/subscription', { method: 'PUT', body: { endpoint, keys } });
}

export const isOnHere = async (userId: string) => localStorage.getItem(OWNER) === userId && Notification.permission === 'granted' && (await current()) !== null;

/** Must follow a click, because the browser asks. Gives null when the answer is no. */
export async function switchOn(userId: string, publicKey: string): Promise<PushState | null> {
  if ((await Notification.requestPermission()) !== 'granted') return null;
  const state = await save(publicKey);
  localStorage.setItem(OWNER, userId);
  return state;
}

export async function switchOff(): Promise<PushState> {
  localStorage.removeItem(OWNER);
  const subscription = await current();
  if (!subscription) return api<PushState>('/push');
  const state = await api<PushState>('/push/unsubscribe', { method: 'POST', body: { endpoint: subscription.endpoint } });
  await subscription.unsubscribe();
  return state;
}

/** Notices end with the session, so whoever had them here gets them again after signing in. */
export async function resumePush(userId: string): Promise<void> {
  if (pushSupport() !== 'ready' || !(await isOnHere(userId))) return;
  const { publicKey } = await api<PushState>('/push');
  if (publicKey) await save(publicKey);
}
