import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { idParams } from '../../../shared/contracts/common';
import { guestComment, guestStatus, saveShare } from '../../../shared/contracts/share';
import { RateLimiter } from '../../core/ratelimit';
import type { Server } from '../../core/server';
import { receiveFromStranger, sendFile } from '../files/routes';
import { openStored } from '../files/service';
import { keepSent, requireRoom } from '../files/strangers';
import { organizationLogo } from '../org/logo';
import { addGuestComment, describeShare, openShare, requireShown, requireUpdates, setGuestStatus } from './public';
import { endShare, getShare, putShare } from './service';

const tokenParams = z.object({ token: z.string().max(100) });
const MINUTE = 60_000;

export function shareRoutes({ app, deps, events, withCtx, receiving }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/workorders/:id/share', withCtx((ctx, req) => getShare(ctx, id(req))));
  app.put('/api/v1/workorders/:id/share', withCtx((ctx, req) => putShare(ctx, id(req), saveShare.parse(req.body))));
  app.delete('/api/v1/workorders/:id/share', withCtx(async (ctx, req) => {
    await endShare(ctx, id(req));
    return { ok: true };
  }));

  // Nobody signs in below. People on the same network often share one address.
  const reads = new RateLimiter(deps.clock, 240);
  const uploads = new RateLimiter(deps.clock, 40, 10 * MINUTE);
  const sends = new RateLimiter(deps.clock, 20, 10 * MINUTE);
  const shareUploads = new RateLimiter(deps.clock, 300, 60 * MINUTE);
  const shareSends = new RateLimiter(deps.clock, 100, 60 * MINUTE);
  const open = (req: FastifyRequest) => openShare({ ...deps, events }, tokenParams.parse(req.params).token);
  const look = (req: FastifyRequest) => {
    reads.take(req.ip);
    return open(req);
  };
  const change = async (req: FastifyRequest) => {
    const guest = await open(req);
    requireUpdates(guest);
    return guest;
  };
  const count = (req: FastifyRequest, shareId: string) => {
    sends.take(req.ip);
    shareSends.take(shareId);
  };

  app.get('/api/v1/public/shares/:token', async (req) => describeShare(await look(req)));
  app.get('/api/v1/public/shares/:token/logo', async (req, reply) =>
    reply.type('image/webp').header('x-content-type-options', 'nosniff').send(await organizationLogo((await look(req)).organization, deps.storage)));
  for (const thumbnail of [false, true]) {
    app.get(`/api/v1/public/shares/:token/files/:id${thumbnail ? '/thumbnail' : ''}`, async (req, reply) => {
      const guest = await look(req);
      await requireShown(guest, id(req));
      return sendFile(reply, await openStored(guest.ctx, deps.storage, id(req), thumbnail));
    });
  }
  app.post('/api/v1/public/shares/:token/files', async (req, reply) => {
    const guest = await change(req);
    uploads.take(req.ip);
    shareUploads.take(guest.share.id);
    const source = { shareId: guest.share.id };
    const saved = await receiving.run(async () => {
      await requireRoom(guest.ctx, source);
      const { name, data } = await receiveFromStranger(req);
      return keepSent(guest.ctx, deps.storage, source, name, data);
    });
    return reply.status(201).send(saved);
  });
  app.post('/api/v1/public/shares/:token/comments', async (req, reply) => {
    const guest = await change(req);
    const input = guestComment.parse(req.body);
    count(req, guest.share.id);
    await addGuestComment(guest, input);
    return reply.status(201).send(await describeShare(guest));
  });
  app.post('/api/v1/public/shares/:token/status', async (req) => {
    const guest = await change(req);
    const input = guestStatus.parse(req.body);
    count(req, guest.share.id);
    await setGuestStatus(guest, input);
    return describeShare(guest);
  });
}
