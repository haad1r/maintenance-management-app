import { z } from 'zod';
import { idList, type FileRef } from './common';
import type { PersonRef } from './people';

const body = z.string().trim().max(5000, 'Use 5,000 characters or fewer.');
export const createComment = z
  .object({ body: body.default(''), mentions: idList.default([]), fileIds: idList.default([]), shared: z.boolean().default(false) })
  .refine((c) => c.body || c.fileIds.length, { path: ['body'], message: 'Write a comment or add a file.' });
export const updateComment = z.object({ body: body.min(1, 'Write a comment.') });
/** `seq` is the newest feed entry on screen; left out, everything so far counts as seen. */
export const markRead = z.object({ seq: z.number().int().min(0).optional() });

export interface FeedEntryBase {
  /** Order in the feed; newer entries have higher numbers. */
  seq: number;
  actor: PersonRef | null;
  /** The name of an outsider who followed a shared link. */
  guest: string | null;
  at: string | Date;
}
export interface CommentEntry extends FeedEntryBase {
  kind: 'comment';
  comment: { id: string; body: string; mentions: PersonRef[]; files: FileRef[]; editedAt: string | Date | null; /** Outsiders see it too. */ shared: boolean };
}
export interface ChangeEntry extends FeedEntryBase {
  kind: 'change';
  verb: string;
  changes: Record<string, { from: unknown; to: unknown }>;
}
export type FeedEntry = CommentEntry | ChangeEntry;
