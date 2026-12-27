import { and, eq, inArray, isNull } from 'drizzle-orm';
import { EMAILED_BY_DEFAULT, type NotificationType } from '../../../shared/contracts/notification';
import { quoted, sentence, whoDid } from '../../../shared/notifications';
import type { Ctx } from '../../core/context';
import { publish } from '../../core/events';
import { queueEmail } from '../../core/outbox';
import { devicesOf, pushLater } from '../push/send';
import { users } from '../../db/schema/auth';
import { notifications, notificationSettings } from '../../db/schema/notifications';
import { memberships } from '../../db/schema/org';

export interface About {
  subjectType: typeof notifications.$inferSelect.subjectType;
  subjectId: string;
  title: string;
  number?: number;
  detail?: string;
  path: string;
  /** The comment or message that `detail` quotes. */
  sourceId?: string;
  /** Makes it come only once for this, such as for one due date. */
  occasion?: string;
}

const DETAIL_LENGTH = 300;
/** The last line of every email sent by `notify`. */
export const HOW_TO_CHOOSE = 'You can choose what you are told about in Settings, under Notifications.';

const shorten = (detail: string) => (detail.length > DETAIL_LENGTH ? `${detail.slice(0, DETAIL_LENGTH)}…` : detail);

/**
 * Tells these people, in the way each of them chose. Leaves out whoever did it and those who have left.
 * Callers pass only people who may see what it is about.
 */
export async function notify(ctx: Ctx, type: NotificationType, { number = null, detail = '', occasion, ...about }: Omit<About, 'number'> & { number?: number | null }, userIds: string[]): Promise<void> {
  const ids = [...new Set(userIds)].filter((id) => id !== ctx.userId);
  if (!ids.length) return;
  const people = await ctx.db
    .select({ id: users.id, email: users.email, setting: notificationSettings })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(notificationSettings, and(eq(notificationSettings.organizationId, memberships.organizationId), eq(notificationSettings.userId, users.id), eq(notificationSettings.type, type)))
    .where(and(eq(memberships.organizationId, ctx.orgId), eq(memberships.status, 'active'), inArray(users.id, ids)));
  const devices = await devicesOf(ctx, people.filter((p) => p.setting?.push ?? true).map((p) => p.id));
  const wanting = people.map(({ setting, ...p }) => ({ ...p, app: setting?.app ?? true, mail: setting?.email ?? EMAILED_BY_DEFAULT.includes(type), phone: devices.some((d) => d.userId === p.id) })).filter((p) => p.app || p.mail || p.phone);
  if (!wanting.length) return;
  const short = shorten(detail);
  const entry = { ...about, type, number, detail: short, guest: ctx.guest ?? null, occasion: occasion ?? null, organizationId: ctx.orgId, actorId: ctx.userId || null, createdAt: ctx.now() };
  // Many messages make one notice, about the newest.
  if (type === 'message') {
    await ctx.db.delete(notifications).where(and(eq(notifications.type, 'message'), eq(notifications.subjectId, about.subjectId), isNull(notifications.readAt), inArray(notifications.userId, ids)));
  }
  const made = await ctx.db.insert(notifications).values(wanting.map((p) => ({ ...entry, userId: p.id, inApp: p.app }))).onConflictDoNothing().returning({ userId: notifications.userId, inApp: notifications.inApp });
  const told = made.filter((m) => m.inApp).map((m) => m.userId);
  if (told.length) publish(ctx, { type, subjectType: 'notification', subjectId: about.subjectId, audience: told });

  const mailed = wanting.filter((p) => p.mail && made.some((m) => m.userId === p.id));
  const phones = devices.filter((d) => made.some((m) => m.userId === d.userId));
  if (!mailed.length && !phones.length) return;
  const [actor] = ctx.userId ? await ctx.db.select({ name: users.name }).from(users).where(eq(users.id, ctx.userId)) : [];
  const what = sentence({ type, who: whoDid(ctx.guest, actor?.name), title: about.title, number, detail: short });
  // Administrators can read subjects in the Email Log, and who writes to whom about what is private.
  const isPrivate = about.subjectType === 'conversation';
  const subject = !isPrivate ? what : type === 'mentioned' ? 'You were mentioned in a message' : 'You have a new message';
  const words = quoted({ type, detail: short });
  // A locked phone shows this to anyone near it, so private messages are not quoted.
  pushLater(ctx, phones, { title: isPrivate ? subject : what, body: isPrivate ? '' : words.slice(0, 160), path: about.path, tag: `${type}-${about.subjectId}` });
  for (const p of mailed) {
    await queueEmail({ db: ctx.db, orgId: ctx.orgId }, { to: p.email, subject, sensitive: isPrivate, text: `${what}.${words && `\n\n${words}`}\n\nOpen it: ${ctx.baseUrl}${about.path}\n\n${HOW_TO_CHOOSE}` });
  }
}

/** The words that were quoted have been changed, or with null taken back. */
export async function requote(ctx: Ctx, sourceId: string, words: string | null): Promise<void> {
  const same = and(eq(notifications.organizationId, ctx.orgId), eq(notifications.sourceId, sourceId));
  const who = { userId: notifications.userId, subjectId: notifications.subjectId };
  const told = words === null ? await ctx.db.delete(notifications).where(same).returning(who) : await ctx.db.update(notifications).set({ detail: shorten(words) }).where(same).returning(who);
  if (told.length) publish(ctx, { type: 'notices_changed', subjectType: 'notification', subjectId: told[0]!.subjectId, audience: told.map((t) => t.userId) });
}

/** Having looked at something, one has seen what was said about it. */
export async function readAbout(ctx: Ctx, subjectId: string): Promise<void> {
  const seen = await ctx.db
    .update(notifications)
    .set({ readAt: ctx.now() })
    .where(and(eq(notifications.organizationId, ctx.orgId), eq(notifications.userId, ctx.userId), eq(notifications.subjectId, subjectId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });
  if (seen.length) publish(ctx, { type: 'notices_read', subjectType: 'notification', subjectId, audience: [ctx.userId] });
}
