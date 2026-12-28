import { z } from 'zod';
import { cents } from './common';

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.'));
export const passwordRule = z.string().min(8, 'Use at least 8 characters.').max(128);
export const personName = z.string().trim().min(1, 'Enter a name.').max(100);

export const createInvites = z.object({
  emails: z.array(email).min(1, 'Enter at least one email address.').max(50, 'Invite up to 50 people at a time.').transform((l) => [...new Set(l)]),
  roleId: z.uuid(),
  teamIds: z.array(z.uuid()).max(50).default([]),
});
/** Name and password are needed only by someone without an account. */
export const acceptInvite = z.object({ name: personName.optional(), password: passwordRule.optional() });

export const updateProfile = z.object({ name: personName.optional(), pictureId: z.uuid().nullable().optional() });

export const updatePerson = z.object({
  version: z.number().int(),
  roleId: z.uuid().optional(),
  visibility: z.enum(['full', 'limited']).nullable().optional(),
  schedulable: z.boolean().optional(),
  hourlyRateCents: cents.nullable().optional(),
});

export const COLOURS = ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'grey'] as const;
export const colour = z.enum(COLOURS);

const teamName = z.string().trim().min(1, 'Enter a name.').max(80);
const members = z
  .array(z.object({ userId: z.uuid(), isAdmin: z.boolean().default(false) }))
  .max(500)
  .refine((l) => new Set(l.map((m) => m.userId)).size === l.length, 'Someone is listed twice.');
export const createTeam = z.object({
  name: teamName,
  description: z.string().trim().max(1000).default(''),
  colour: colour.default('blue'),
  members: members.default([]),
});
export const updateTeam = z.object({
  version: z.number().int(),
  name: teamName.optional(),
  description: z.string().trim().max(1000).optional(),
  colour: colour.optional(),
  members: members.optional(),
});

export interface PersonRef {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** False once someone is deactivated: still shown on old records, never offered for new ones. */
  active: boolean;
}
export interface TeamRef {
  id: string;
  name: string;
  colour: string;
}
export interface Person extends PersonRef {
  email: string;
  status: 'active' | 'deactivated';
  role: { id: string; name: string };
  teams: TeamRef[];
  visibility: 'full' | 'limited' | null;
  schedulable: boolean;
  /** What an hour of their work costs. Null also for those who may not see it. */
  hourlyRateCents: number | null;
  lastVisitAt: string | Date | null;
  /** Has chosen a password. People brought over from a file have not, until they do. */
  signedUp: boolean;
  version: number;
}
/** Emails are not going out. `count` is how many are stuck since the last one that went out. */
export interface EmailProblem {
  error: string;
  count: number;
}

export interface EmailLogEntry {
  id: string;
  to: string;
  subject: string;
  /** Null when it holds a private link. */
  text: string | null;
  /** `kept` was written while no email account was connected. `held` is not on the list of addresses that may be written to. */
  status: 'kept' | 'waiting' | 'sent' | 'failed' | 'held';
  attempts: number;
  /** When it is tried again. */
  nextAt: string | Date | null;
  error: string;
  createdAt: string | Date;
  sentAt: string | Date | null;
}
export interface Invite {
  id: string;
  email: string;
  role: { id: string; name: string };
  expiresAt: string | Date;
  expired: boolean;
}
export interface Team extends TeamRef {
  description: string;
  memberCount: number;
  members: (PersonRef & { isAdmin: boolean })[];
  createdBy: string | null;
  version: number;
}
