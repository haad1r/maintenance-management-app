import { sql } from 'drizzle-orm';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { Clock } from './core/clock';
import { AppError, databaseError, ERROR_STATUS, errorBody } from './core/errors';
import type { EventBus } from './core/events';
import { securityHeaders } from './core/headers';
import { loggerOptions, report } from './core/logging';
import { createServer } from './core/server';
import type { Storage } from './core/storage';
import type { Db } from './db/client';
import { createAuth } from './modules/auth/auth';
import { assetRoutes } from './modules/assets/routes';
import { authRoutes } from './modules/auth/routes';
import { categoryRoutes } from './modules/categories/routes';
import { choiceRoutes } from './modules/choices/routes';
import { commentRoutes } from './modules/comments/routes';
import { emailRoutes } from './modules/emails/routes';
import { eventRoutes } from './modules/events/routes';
import { fileRoutes } from './modules/files/routes';
import { locationRoutes } from './modules/locations/routes';
import { automationRoutes } from './modules/automations/routes';
import { meterRoutes } from './modules/meters/routes';
import { orgRoutes } from './modules/org/routes';
import { planRoutes } from './modules/plans/routes';
import { partRoutes } from './modules/parts/routes';
import { peopleRoutes } from './modules/people/routes';
import { portalRoutes } from './modules/portals/routes';
import { procedureRoutes } from './modules/procedures/routes';
import { messageRoutes } from './modules/messages/routes';
import { codeRoutes } from './modules/codes/routes';
import { pushRoutes } from './modules/push/routes';
import { notificationRoutes } from './modules/notifications/routes';
import { templateRoutes } from './modules/templates/routes';
import { purchaseOrderRoutes } from './modules/purchaseorders/routes';
import { dashboardRoutes } from './modules/dashboards/routes';
import { customerRoutes } from './modules/customers/routes';
import { quoteRoutes } from './modules/quotes/routes';
import { rotationRoutes } from './modules/rotations/routes';
import { integrationRoutes } from './modules/integrations/routes';
import { importRoutes } from './modules/imports/routes';
import { exportRoutes } from './modules/exports/routes';
import { reportRoutes } from './modules/reports/routes';
import { requestRoutes } from './modules/requests/routes';
import { roleRoutes } from './modules/roles/routes';
import { savedFilterRoutes } from './modules/savedfilters/routes';
import { shareRoutes } from './modules/shares/routes';
import { teamRoutes } from './modules/teams/routes';
import { vendorRoutes } from './modules/vendors/routes';
import { workOrderRoutes } from './modules/workorders/routes';

declare module 'fastify' {
  interface FastifyInstance {
    events: EventBus;
  }
}

export interface AppDeps {
  db: Db;
  clock: Clock;
  storage: Storage;
  baseUrl: string;
  /** Signs session cookies. */
  secret: string;
  /** Addresses of the proxies in front of the server, such as `uniquelocal`. Only these may say who is really asking. */
  trustedProxies?: string;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: loggerOptions(), trustProxy: deps.trustedProxies || false });

  app.setErrorHandler((thrown: FastifyError | AppError | ZodError, _req, reply) => {
    const err = databaseError(thrown) ?? thrown;
    if (err instanceof AppError) {
      return reply.status(ERROR_STATUS[err.code]).send(errorBody(err.code, err.message, err.fields));
    }
    if (err instanceof ZodError) {
      const fields = Object.fromEntries(err.issues.map((i) => [i.path.join('.'), i.message]));
      return reply.status(422).send(errorBody('invalid', 'Please check the highlighted fields.', fields));
    }
    const status = 'statusCode' in err ? err.statusCode : undefined;
    if (status === 429) return reply.status(429).send(errorBody('rate_limited', 'Too many attempts. Please wait a minute.'));
    if (status && status >= 400 && status < 500) return reply.status(422).send(errorBody('invalid', 'The request could not be read.'));
    if (process.env.NODE_ENV !== 'test') report('A request failed.', err);
    return reply.status(500).send(errorBody('internal', 'Something went wrong. Please try again.'));
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send(errorBody('not_found', 'Not found.')));

  securityHeaders(app, deps.baseUrl);
  const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
  app.addHook('onRequest', async (req) => {
    const origin = req.headers.origin;
    if (!SAFE.has(req.method) && origin !== undefined && origin !== deps.baseUrl) {
      throw new AppError('forbidden', 'This request came from another website.');
    }
  });

  // Asked every few seconds by a web host, so it is only written down when something is wrong.
  for (const path of ['/api/health', '/api/v1/health']) {
    app.get(path, { logLevel: 'warn' }, async (_req, reply) => {
      const database = await deps.db.execute(sql`select 1`).then(() => true, () => false);
      return reply.status(database ? 200 : 503).header('cache-control', 'no-store').send({ ok: database, database });
    });
  }

  const server = createServer(app, deps, createAuth(deps));
  authRoutes(server);
  roleRoutes(server);
  peopleRoutes(server);
  emailRoutes(server);
  teamRoutes(server);
  orgRoutes(server);
  await fileRoutes(server);
  locationRoutes(server);
  categoryRoutes(server);
  vendorRoutes(server);
  customerRoutes(server);
  quoteRoutes(server);
  rotationRoutes(server);
  integrationRoutes(server);
  importRoutes(server);
  assetRoutes(server);
  partRoutes(server);
  meterRoutes(server);
  automationRoutes(server);
  planRoutes(server);
  purchaseOrderRoutes(server);
  workOrderRoutes(server);
  procedureRoutes(server);
  templateRoutes(server);
  messageRoutes(server);
  notificationRoutes(server);
  pushRoutes(server);
  codeRoutes(server);
  reportRoutes(server);
  exportRoutes(server);
  dashboardRoutes(server);
  requestRoutes(server);
  portalRoutes(server);
  shareRoutes(server);
  commentRoutes(server);
  savedFilterRoutes(server);
  choiceRoutes(server);
  eventRoutes(server);

  app.decorate('events', server.events);
  return app;
}
