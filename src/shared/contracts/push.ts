import { z } from 'zod';

const endpoint = z.url({ protocol: /^https$/ }).max(1000);
const key = (least: number, most: number) => z.string().regex(/^[A-Za-z0-9_-]+=*$/).min(least).max(most);
/** What the browser gives when someone allows notices. */
export const subscribePush = z.object({ endpoint, keys: z.object({ p256dh: key(80, 100), auth: key(20, 40) }) });
export const unsubscribePush = z.object({ endpoint });

export interface PushState {
  /** Null when this server cannot send to phones. */
  publicKey: string | null;
  /** On how many devices this person gets notices. */
  devices: number;
}
/** What arrives on the phone, where `public/sw.js` shows it. */
export interface PushMessage {
  title: string;
  body: string;
  path: string;
  /** A newer notice with the same tag takes the place of the older one. */
  tag: string;
}
