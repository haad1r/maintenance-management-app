import { and, desc, eq, inArray, isNull, lt } from 'drizzle-orm';
import type { z } from 'zod';
import { EMAILED_BY_DEFAULT, type NotificationPage, type notificationPage, type NotificationSetting, NOTIFICATION_TYPES, type NotificationType } from '../../../shared/contracts/notification';
import type { Permission } from '../../../shared/permissions';
import type { Ctx } from '../../core/context';
import { publish } from '../../core/events';
import { personRefs } from '../../core/people';
import { can } from '../../core/permissions';
import { approvesOrders } from '../purchaseorders/approval';
import { notifications, notificationSettings } from '../../db/schema/notifications';

const mine = (ctx: Ctx) => and(eq(notifications.organizationId, ctx.orgId), eq(notifications.userId, ctx.userId), eq(notifications.inApp, true));

export async function listNotifications(ctx: Ctx, { limit, before }: z.output<typeof notificationPage>): Promise<NotificationPage> {
  const rows = await ctx.db
    .select()
    .from(notifications)
    .where(and(mine(ctx), before === undefined ? undefined : lt(notifications.seq, before)))
    .orderBy(desc(notifications.seq))
    .limit(limit + 1);
  const people = await personRefs(ctx, rows.map((r) => r.actorId));
  return {
    items: rows.slice(0, limit).map(({ id, seq, type, actorId, guest, title, number, detail, path, createdAt, readAt }) => ({ id, seq, type, actor: people.get(actorId ?? '') ?? null, guest, title, number, detail, path, at: createdAt, read: readAt !== null })),
    more: rows.length > limit,
  };
}

export const countNotifications = (ctx: Ctx): Promise<number> => ctx.db.$count(notifications, and(mine(ctx), isNull(notifications.readAt)));

export async function markNotificationsRead(ctx: Ctx, ids?: string[]): Promise<void> {
  if (ids && !ids.length) return;
  await ctx.db.update(notifications).set({ readAt: ctx.now() }).where(and(mine(ctx), isNull(notifications.readAt), ids ? inArray(notifications.id, ids) : undefined));
  publish(ctx, { type: 'notices_read', subjectType: 'notification', subjectId: ctx.userId, audience: [ctx.userId] });
}

/** Types that only some people can ever receive. */
const NEEDS: Partial<Record<NotificationType, Permission>> = {
  assigned: 'workorder.view', mentioned: 'workorder.view', commented: 'workorder.view', status_changed: 'workorder.view', due_soon: 'workorder.view', overdue: 'workorder.view',
  request_new: 'request.decide', request_approved: 'request.create', request_declined: 'request.create', message: 'message.use', low_stock: 'part.view', order_approved: 'purchaseorder.create', order_rejected: 'purchaseorder.create', quote_approved: 'quote.create', quote_denied: 'quote.create', automation: 'meter.view',
};

export async function readSettings(ctx: Ctx): Promise<{ items: NotificationSetting[] }> {
  const chosen = await ctx.db.select().from(notificationSettings).where(and(eq(notificationSettings.organizationId, ctx.orgId), eq(notificationSettings.userId, ctx.userId)));
  const approves = await approvesOrders(ctx);
  const receives = (type: NotificationType) => {
    if (type.startsWith('order_') && !ctx.purchaseOrders) return false;
    return type === 'order_approval' ? approves : !NEEDS[type] || can(ctx, NEEDS[type]);
  };
  return {
    items: NOTIFICATION_TYPES.filter(receives).map((type) => {
      const own = chosen.find((c) => c.type === type);
      return { type, app: own?.app ?? true, email: own?.email ?? EMAILED_BY_DEFAULT.includes(type), push: own?.push ?? true };
    }),
  };
}

export async function changeSetting(ctx: Ctx, { type, app, email, push }: NotificationSetting): Promise<void> {
  await ctx.db
    .insert(notificationSettings)
    .values({ organizationId: ctx.orgId, userId: ctx.userId, type, app, email, push })
    .onConflictDoUpdate({ target: [notificationSettings.organizationId, notificationSettings.userId, notificationSettings.type], set: { app, email, push } });
}
