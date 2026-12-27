import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { idParams } from '../../../shared/contracts/common';
import { createPortal, publicRequest, updatePortal } from '../../../shared/contracts/portal';
import { choiceKind } from '../../../shared/contracts/request';
import { listParams } from '../../core/listing';
import { RateLimiter } from '../../core/ratelimit';
import { notFound } from '../../core/records';
import type { Server } from '../../core/server';
import { receiveFromStranger } from '../files/routes';
import { keepSent, requireRoom } from '../files/strangers';
import { organizationLogo } from '../org/logo';
import { describePortal, openPortal, portalChoices, submitRequest, takesFiles } from './public';
import { addPortal, changePortal, getPortal, listPortals, portalQr, removePortal, replaceLink } from './service';

const tokenParams = z.object({ token: z.string().max(100) });
const MINUTE = 60_000;

export function portalRoutes({ app, deps, events, withCtx, receiving }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/portals', withCtx((ctx) => listPortals(ctx)));
  app.post('/api/v1/portals', withCtx(async (ctx, req, reply) => reply.status(201).send(await addPortal(ctx, createPortal.parse(req.body)))));
  app.get('/api/v1/portals/:id', withCtx((ctx, req) => getPortal(ctx, id(req))));
  app.patch('/api/v1/portals/:id', withCtx((ctx, req) => changePortal(ctx, id(req), updatePortal.parse(req.body))));
  app.post('/api/v1/portals/:id/link', withCtx((ctx, req) => replaceLink(ctx, id(req))));
  app.get('/api/v1/portals/:id/qr', withCtx(async (ctx, req, reply) => reply.type('image/svg+xml').send(await portalQr(ctx, deps.baseUrl, id(req)))));
  app.delete('/api/v1/portals/:id', withCtx(async (ctx, req) => {
    await removePortal(ctx, id(req));
    return { ok: true };
  }));

  // Nobody signs in below. People on the same network often share one address.
  const reads = new RateLimiter(deps.clock, 240);
  const uploads = new RateLimiter(deps.clock, 40, 10 * MINUTE);
  const sends = new RateLimiter(deps.clock, 10, 10 * MINUTE);
  const sendsAnHour = new RateLimiter(deps.clock, 30, 60 * MINUTE);
  const portalUploads = new RateLimiter(deps.clock, 300, 60 * MINUTE);
  const portalSends = new RateLimiter(deps.clock, 100, 60 * MINUTE);
  const visit = (req: FastifyRequest) => openPortal({ ...deps, events }, tokenParams.parse(req.params).token);

  app.get('/api/v1/public/portals/:token', async (req) => {
    reads.take(req.ip);
    return describePortal(await visit(req));
  });
  app.get('/api/v1/public/portals/:token/logo', async (req, reply) => {
    reads.take(req.ip);
    return reply.type('image/webp').header('x-content-type-options', 'nosniff').send(await organizationLogo((await visit(req)).organization, deps.storage));
  });
  app.get('/api/v1/public/portals/:token/choices/:kind', async (req) => {
    reads.take(req.ip);
    return portalChoices(await visit(req), choiceKind.parse(req.params).kind, listParams.parse(req.query));
  });
  app.post('/api/v1/public/portals/:token/files', async (req, reply) => {
    const who = await visit(req);
    if (!takesFiles(who)) throw notFound();
    uploads.take(req.ip);
    portalUploads.take(who.portal.id);
    const saved = await receiving.run(async () => {
      const source = { portalId: who.portal.id };
      await requireRoom(who.ctx, source);
      const { name, data } = await receiveFromStranger(req);
      return keepSent(who.ctx, deps.storage, source, name, data);
    });
    return reply.status(201).send(saved);
  });
  app.post('/api/v1/public/portals/:token/requests', async (req, reply) => {
    const who = await visit(req);
    sends.take(req.ip);
    sendsAnHour.take(req.ip);
    const input = publicRequest.parse(req.body);
    // The sender is told it worked, so that it does not try another way.
    if (!input.website) {
      portalSends.take(who.portal.id);
      await submitRequest(who, input);
    }
    return reply.status(201).send({ ok: true });
  });
}
