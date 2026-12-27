import { notificationPage, notificationSetting, readNotifications } from '../../../shared/contracts/notification';
import type { Server } from '../../core/server';
import { changeSetting, countNotifications, listNotifications, markNotificationsRead, readSettings } from './service';

/** Everyone signed in has their own. */
export function notificationRoutes({ app, withCtx }: Server) {
  app.get('/api/v1/notifications', withCtx((ctx, req) => listNotifications(ctx, notificationPage.parse(req.query))));
  app.get('/api/v1/notifications/unread-count', withCtx(async (ctx) => ({ count: await countNotifications(ctx) })));
  app.post('/api/v1/notifications/read', withCtx(async (ctx, req) => {
    await markNotificationsRead(ctx, readNotifications.parse(req.body ?? {}).ids);
    return { ok: true };
  }));
  app.get('/api/v1/notifications/settings', withCtx((ctx) => readSettings(ctx)));
  app.put('/api/v1/notifications/settings', withCtx(async (ctx, req) => {
    await changeSetting(ctx, notificationSetting.parse(req.body));
    return readSettings(ctx);
  }));
}
