import { z } from 'zod';
import type { Answer, Item } from '../procedure';
import type { NamedMeter } from './procedure';
import { idList, type FileRef } from './common';
import type { Priority, WorkOrderStatus } from './workorder';

/** Where outsiders see a shared work order. */
export const sharePath = (token: string) => `/shared/${token}`;

export const saveShare = z.object({
  /** Whether they can also comment, add pictures, and start the work or put it on hold. */
  canUpdate: z.boolean(),
  /** The last day the link works. */
  expiresOn: z.iso.date().nullable(),
});
export interface Share extends z.output<typeof saveShare> {
  token: string;
  expired: boolean;
  createdAt: string | Date;
}

export const GUEST_STATUSES = ['in_progress', 'on_hold'] as const satisfies readonly WorkOrderStatus[];
export const guestName = z.string().trim().min(1, 'Enter your name.').max(80, 'Use 80 characters or fewer.');
export const guestComment = z
  .object({ name: guestName, body: z.string().trim().max(5000, 'Use 5,000 characters or fewer.').default(''), fileIds: idList.default([]) })
  .refine((c) => c.body || c.fileIds.length, { path: ['body'], message: 'Write a comment or add a file.' })
  .refine((c) => c.fileIds.length <= 20, { path: ['fileIds'], message: 'Add up to 20 files at a time.' });
export const guestStatus = z.object({ name: guestName, status: z.enum(GUEST_STATUSES, 'You can start this work or put it on hold.') });

/** All that someone with the link gets to see. */
export interface PublicShare {
  organization: { name: string; colour: string | null; hasLogo: boolean; timeZone: string; dateFormat: string };
  canUpdate: boolean;
  number: number;
  title: string;
  description: string;
  status: WorkOrderStatus;
  priority: Priority;
  dueDate: string | null;
  dueTime: string | null;
  startDate: string | null;
  startTime: string | null;
  overdue: boolean;
  location: string | null;
  asset: string | null;
  pictures: FileRef[];
  files: FileRef[];
  /** Only the items that show with the answers given. */
  procedure: { name: string; items: Item[]; meters: NamedMeter[]; files: FileRef[]; answers: Record<string, { value: Answer; files: FileRef[] }> } | null;
  /** Oldest first. */
  comments: { id: string; name: string; guest: boolean; body: string; files: FileRef[]; at: string | Date }[];
}
