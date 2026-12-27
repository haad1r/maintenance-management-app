import { z } from 'zod';
import { idList, type FileRef } from './common';
import type { PersonRef } from './people';

const body = z.string().trim().max(5000, 'Use 5,000 characters or fewer.');
const groupName = z.string().trim().max(100, 'Use 100 characters or fewer.');
const seq = z.coerce.number().int().min(0);

export const startConversation = z.object({
  /** One person without a name gives the conversation the two of you already have, if any. */
  personIds: idList.refine((l) => l.length > 0, 'Choose at least one person.'),
  name: groupName.default(''),
});
export const updateConversation = z.object({ name: groupName, addIds: idList }).partial();
export const muteConversation = z.object({ muted: z.boolean() });
export const sendMessage = z
  .object({ body: body.default(''), mentions: idList.default([]), fileIds: idList.default([]), parentId: z.uuid().nullable().default(null) })
  .refine((m) => m.body || m.fileIds.length, { path: ['body'], message: 'Write a message or add a file.' });
export const updateMessage = z.object({ body: body.min(1, 'Write a message.') });
/** The newest one on screen; left out, everything so far counts as seen. */
export const readMessages = z.object({ seq: seq.optional() });
export const messagePage = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Those just before this one. */
  before: seq.optional(),
  /** This one and everything after it. */
  since: seq.optional(),
});
export const messageSearch = z.object({ q: z.string().trim().max(200).default('') });

export interface Message {
  id: string;
  /** Order; newer ones have higher numbers. */
  seq: number;
  kind: 'message' | 'joined';
  author: PersonRef | null;
  body: string;
  mentions: PersonRef[];
  files: FileRef[];
  at: string | Date;
  editedAt: string | Date | null;
  /** The message it replies to. */
  parentId: string | null;
  replies: { count: number; lastAt: string | Date | null };
  /** Only shown because it has replies. */
  deleted: boolean;
}
export interface Conversation {
  id: string;
  kind: 'all' | 'team' | 'direct' | 'group';
  name: string;
  /** Only groups have one of their own; the others are named after who is in them. */
  ownName: string;
  colour: string | null;
  people: PersonRef[];
  last: Message | null;
  unread: number;
  muted: boolean;
}
export type ConversationRef = Pick<Conversation, 'id' | 'name' | 'kind'>;
export interface MessagePage {
  /** Oldest first. */
  items: Message[];
  /** Whether there are older ones. */
  more: boolean;
}
export interface ThreadSummary {
  message: Message;
  conversation: ConversationRef;
  unread: number;
}
export interface Thread {
  conversation: ConversationRef;
  parent: Message;
  replies: Message[];
}
export type FoundMessage = Message & { conversation: ConversationRef };
