import { z } from 'zod';
import { WEBHOOK_EVENT_NAMES, type WebhookEvent } from '../webhooks';
import { version } from './common';
import type { PersonRef } from './people';

const name = z.string().trim().min(1, 'Enter a name.').max(80);

export const createApiKey = z.object({ name, readOnly: z.boolean().default(true), expiresInDays: z.number().int().min(1).max(3650).nullable().default(null) });

export interface ApiKey {
  id: string;
  name: string;
  /** The first letters, to tell keys apart. The rest is never shown again. */
  prefix: string;
  readOnly: boolean;
  /** It does what this person may do. */
  createdBy: PersonRef;
  createdAt: string | Date;
  lastUsedAt: string | Date | null;
  expiresAt: string | Date | null;
  expired: boolean;
}
export interface NewApiKey {
  key: ApiKey;
  secret: string;
}

const url = z
  .string()
  .trim()
  .max(2000)
  .refine((s) => {
    try {
      const u = new URL(s);
      return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname;
    } catch {
      return false;
    }
  }, 'Enter an address that starts with https://.')
  .refine((s) => !URL.canParse(s) || (!new URL(s).username && !new URL(s).password), 'Leave out the name and password.');
const fields = { name, url, events: z.array(z.enum(WEBHOOK_EVENT_NAMES)).min(1, 'Choose at least one event.').transform((l) => [...new Set(l)]), active: z.boolean() };
export const createWebhook = z.object({ ...fields, active: fields.active.default(true) });
export const updateWebhook = z.object(fields).partial().extend({ version });

export interface Webhook {
  id: string;
  name: string;
  url: string;
  events: WebhookEvent[];
  active: boolean;
  /** Proves to the receiver that a message is from here. */
  secret: string;
  /** How the last finished message went. */
  lastStatus: 'sent' | 'failed' | null;
  version: number;
}
export interface WebhookDelivery {
  id: string;
  event: WebhookEvent | 'test';
  body: string;
  status: 'waiting' | 'sent' | 'failed';
  attempts: number;
  /** When it is tried again. */
  nextAt: string | Date | null;
  httpStatus: number | null;
  error: string;
  createdAt: string | Date;
  finishedAt: string | Date | null;
}
