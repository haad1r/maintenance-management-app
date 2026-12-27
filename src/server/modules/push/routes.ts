import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { type PushState, subscribePush, unsubscribePush } from '../../../shared/contracts/push';
import { inTx, type Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import type { Server } from '../../core/server';
import type { Db } from '../../db/client';
import { sessions } from '../../db/schema/auth';
import { pushSubscriptions } from '../../db/schema/push';
import { pushKey } from './send';

const MOST_DEVICES = 10;

/** Someone who left gets nothing more. */
export const forgetDevices = (db: Db, userId: string) => db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));

async function state(ctx: Ctx): Promise<PushState> {
  const rows = await ctx.db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId)).where(and(eq(pushSubscriptions.userId, ctx.userId), gt(sessions.expiresAt, ctx.now())));
  return { publicKey: pushKey(), devices: rows.length };
}

/** Everyone signed in looks after their own devices. */
export function pushRoutes({ app, auth, withCtx }: Server) {
  const sessionOf = async (req: FastifyRequest): Promise<string> => {
    const found = await auth.api.getSession({ headers: new Headers({ cookie: req.headers.cookie ?? '' }), query: { disableRefresh: true } });
    if (!found) throw new AppError('unauthenticated', 'Please sign in.');
    return found.session.id;
  };
  app.get('/api/v1/push', withCtx((ctx) => state(ctx)));
  app.put('/api/v1/push/subscription', withCtx(async (ctx, req) => {
    const { endpoint, keys } = subscribePush.parse(req.body);
    if (!pushKey()) throw new AppError('invalid', 'This server cannot send notices to phones.');
    const now = { userId: ctx.userId, sessionId: await sessionOf(req), ...keys };
    await inTx(ctx, async (tx) => {
      // A device belongs to whoever signed in on it last.
      await tx.db.insert(pushSubscriptions).values({ endpoint, ...now, createdAt: tx.now() }).onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: now });
      const all = await tx.db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, tx.userId)).orderBy(desc(pushSubscriptions.createdAt));
      const tooMany = all.slice(MOST_DEVICES).map((r) => r.id);
      if (tooMany.length) await tx.db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, tooMany));
    });
    return state(ctx);
  }));
  app.post('/api/v1/push/unsubscribe', withCtx(async (ctx, req) => {
    const { endpoint } = unsubscribePush.parse(req.body);
    await ctx.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, ctx.userId), eq(pushSubscriptions.endpoint, endpoint)));
    return state(ctx);
  }));
}
