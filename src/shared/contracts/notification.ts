import { z } from 'zod';
import { idList } from './common';
import type { PersonRef } from './people';

export const NOTIFICATION_TYPES = ['assigned', 'mentioned', 'commented', 'status_changed', 'due_soon', 'overdue', 'request_new', 'request_approved', 'request_declined', 'message', 'low_stock', 'order_approval', 'order_approved', 'order_rejected', 'quote_approved', 'quote_denied', 'automation'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Until someone chooses otherwise: everything in the app, and by email what asks something of them. */
export const EMAILED_BY_DEFAULT: NotificationType[] = ['assigned', 'mentioned', 'due_soon', 'overdue', 'request_new', 'request_approved', 'request_declined', 'low_stock', 'order_approval', 'order_approved', 'order_rejected', 'quote_approved', 'quote_denied', 'automation'];

export const notificationPage = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), before: z.coerce.number().int().optional() });
/** All of them when left out. */
export const readNotifications = z.object({ ids: idList.optional() });
export const notificationSetting = z.object({ type: z.enum(NOTIFICATION_TYPES), app: z.boolean(), email: z.boolean(), push: z.boolean().default(true) });
export type NotificationSetting = z.output<typeof notificationSetting>;

export interface Notification {
  id: string;
  /** Order; newer ones have higher numbers. */
  seq: number;
  type: NotificationType;
  /** Null when nobody did it, such as for a reminder. */
  actor: PersonRef | null;
  /** Someone outside the organization who did it. */
  guest: string | null;
  /** What it is about. Empty for a conversation between two. */
  title: string;
  number: number | null;
  /** What was said, the new status or the reason. */
  detail: string;
  path: string;
  at: string | Date;
  read: boolean;
}
export interface NotificationPage {
  items: Notification[];
  more: boolean;
}
