import { eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { updateProfile } from '../../../shared/contracts/people';
import type { Ctx } from '../../core/context';
import { ERROR_STATUS, errorBody, type ErrorCode } from '../../core/errors';
import { RateLimiter } from '../../core/ratelimit';
import type { Server } from '../../core/server';
import { users } from '../../db/schema/auth';
import { memberships, organizations } from '../../db/schema/org';
import { roles } from '../../db/schema/roles';
import { approvesOrders } from '../purchaseorders/approval';
import { presentOrg } from '../org/routes';
import { updateOwnProfile } from '../people/profile';

/** The only sign-in library routes reachable from outside. */
const ALLOWED = new Set([
  'GET get-session',
  'GET list-sessions',
  'POST sign-in/email',
  'POST sign-out',
  'POST request-password-reset',
  'POST reset-password',
  'POST change-password',
  'POST revoke-session',
  'POST revoke-other-sessions',
]);

function codeFor(status: number): ErrorCode {
  if (status >= 500) return 'internal';
  const known: Record<number, ErrorCode> = { 401: 'unauthenticated', 403: 'forbidden', 404: 'not_found', 429: 'rate_limited' };
  return known[status] ?? 'invalid';
}

export function authRoutes({ app, deps, auth, withCtx }: Server) {
  const perEmail = new RateLimiter(deps.clock, 5);
  const perAddress = new RateLimiter(deps.clock, 60);

  const forward = (req: FastifyRequest) =>
    auth.handler(
      new Request(new URL(req.url, deps.baseUrl), {
        method: req.method,
        headers: Object.entries(req.headers).flatMap(([k, v]): [string, string][] =>
          v === undefined || k === 'content-length' ? [] : [[k, Array.isArray(v) ? v.join(', ') : v]],
        ),
        ...(req.method === 'POST' ? { body: JSON.stringify(req.body ?? {}) } : {}),
      }),
    );

  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async (req, reply) => {
      const path = (req.params as { '*': string })['*'];
      if (path.startsWith('sign-up')) return reply.status(403).send(errorBody('forbidden', 'Accounts are created by invitation.'));
      if (!ALLOWED.has(`${req.method} ${path}`)) return reply.callNotFound();

      const guarded = path === 'sign-in/email' || path === 'request-password-reset';
      const email = String((req.body as { email?: unknown } | undefined)?.email ?? '').trim().toLowerCase();
      // Counted before the password is checked, so that sending many at once does not get around the limit.
      const undo = guarded ? [perAddress.take(`${path}:${req.ip}`), perEmail.take(`${path}:${email}`)] : [];

      const res = await forward(req);
      if (path === 'sign-in/email' && res.status < 400) for (const take of undo) take();
      for (const cookie of res.headers.getSetCookie()) reply.header('set-cookie', cookie);
      if (res.status >= 400) {
        const code = codeFor(res.status);
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        const message = code === 'internal' ? undefined : body?.message;
        return reply.status(ERROR_STATUS[code]).send(errorBody(code, message ?? 'Something went wrong. Please try again.'));
      }
      return reply.status(res.status).type('application/json').send(await res.text());
    },
  });

  const readMe = async (ctx: Ctx) => {
    const [row] = await ctx.db
      .select({
        user: { id: users.id, name: users.name, email: users.email, image: users.image },
        organization: organizations,
        role: { id: roles.id, name: roles.name, preset: roles.preset },
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .innerJoin(roles, eq(roles.id, memberships.roleId))
      .where(eq(memberships.id, ctx.membershipId));
    return { ...row!, organization: presentOrg(ctx, row!.organization), membershipId: ctx.membershipId, permissions: [...ctx.permissions], visibility: ctx.visibility, approvesOrders: await approvesOrders(ctx) };
  };
  app.get('/api/v1/me', withCtx(readMe));
  app.patch('/api/v1/me', withCtx(async (ctx, req) => {
    await updateOwnProfile(ctx, updateProfile.parse(req.body));
    return readMe(ctx);
  }));
}
