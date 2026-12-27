import { and, eq, isNull, lt, or } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppDeps } from '../app';
import { sessions } from '../db/schema/auth';
import { memberships } from '../db/schema/org';
import { KeyHolders } from '../modules/integrations/keys';
import type { Auth } from '../modules/auth/auth';
import { loadContext, type Ctx } from './context';
import { AppError } from './errors';
import { EventBus } from './events';
import { Turns } from './ratelimit';

type CtxHandler = (ctx: Ctx, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/** What every module's routes receive. */
export interface Server {
  app: FastifyInstance;
  deps: AppDeps;
  auth: Auth;
  events: EventBus;
  /** For files from people who are not signed in: each is held in memory while it arrives. */
  receiving: Turns;
  /** For connections that stay open: whether the same person is still signed in to the same organization. */
  stillSignedIn(req: FastifyRequest, orgId: string): Promise<boolean>;
  withCtx(handler: CtxHandler): (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
}

export function createServer(app: FastifyInstance, deps: AppDeps, auth: Auth): Server {
  const events = new EventBus();
  const keys = new KeyHolders({ ...deps, events });
  const contextOf = async (req: FastifyRequest, reply?: FastifyReply) => {
    const headers = new Headers(req.headers.cookie ? { cookie: req.headers.cookie } : {});
    // A session in use is renewed from time to time, which only helps if the browser gets the new cookie.
    const session = await auth.api.getSession({ headers, returnHeaders: true, query: { disableRefresh: !reply } });
    for (const cookie of session.headers.getSetCookie()) reply?.header('set-cookie', cookie);
    if (!session.response) return null;
    const ctx = await loadContext({ ...deps, events }, session.response.user.id);
    return ctx && (await isStillThere(ctx, session.response.session.id, !!reply && req.headers['x-hic-active'] === '1')) ? ctx : null;
  };
  /** The page says with each request whether someone is there, because it also fetches things by itself. */
  const isStillThere = async ({ idleMinutes, now }: Ctx, id: string, active: boolean): Promise<boolean> => {
    if (!idleMinutes) return true;
    const mine = eq(sessions.id, id);
    const [row] = await deps.db.select({ last: sessions.lastUsedAt }).from(sessions).where(mine);
    const idle = row?.last ? now().getTime() - row.last.getTime() : null;
    if (idle !== null && idle > idleMinutes * 60_000) {
      await deps.db.delete(sessions).where(mine);
      return false;
    }
    if (idle === null || (active && idle > 30_000)) await deps.db.update(sessions).set({ lastUsedAt: now() }).where(mine);
    return true;
  };
  return {
    app,
    deps,
    auth,
    events,
    receiving: new Turns(8, 100),
    stillSignedIn: async (req, orgId) => (await contextOf(req))?.orgId === orgId,
    withCtx: (handler) => async (req, reply) => {
      // With a key, whoever happens to be signed in does not matter.
      if (req.headers.authorization !== undefined) return handler(await keys.contextOf(req, req.headers.authorization), req, reply);
      const ctx = await contextOf(req, reply);
      if (!ctx) throw new AppError('unauthenticated', 'Please sign in.');
      const hourAgo = new Date(ctx.now().getTime() - 3600_000);
      await ctx.db
        .update(memberships)
        .set({ lastVisitAt: ctx.now() })
        .where(and(eq(memberships.id, ctx.membershipId), or(isNull(memberships.lastVisitAt), lt(memberships.lastVisitAt, hourAgo))));
      return handler(ctx, req, reply);
    },
  };
}
