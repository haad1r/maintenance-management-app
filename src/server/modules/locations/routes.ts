import { z } from 'zod';
import { deleteTree, idParams } from '../../../shared/contracts/common';
import { createLocation, updateLocation } from '../../../shared/contracts/location';
import { codeLabel, generateCode } from '../../core/codes';
import { listParams } from '../../core/listing';
import { can } from '../../core/permissions';
import { AppError } from '../../core/errors';
import type { Server } from '../../core/server';
import { addLocation, changeLocation, getLocation, listLocations, removeLocation } from './service';

export function locationRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/locations', withCtx((ctx, req) => listLocations(ctx, listParams.parse(req.query))));
  app.post('/api/v1/locations', withCtx(async (ctx, req, reply) => reply.status(201).send(await addLocation(ctx, createLocation.parse(req.body)))));
  app.get('/api/v1/locations/:id', withCtx((ctx, req) => getLocation(ctx, id(req))));
  app.patch('/api/v1/locations/:id', withCtx((ctx, req) => changeLocation(ctx, id(req), updateLocation.parse(req.body))));
  app.delete('/api/v1/locations/:id', withCtx(async (ctx, req) => {
    await removeLocation(ctx, id(req), deleteTree.parse(req.body ?? {}).children);
    return { ok: true };
  }));

  app.post('/api/v1/codes', withCtx(async (ctx) => ({ code: await generateCode(ctx) })));
  app.get('/api/v1/codes/:code/label', withCtx(async (ctx, req, reply) => {
    if (!can(ctx, 'location.view') && !can(ctx, 'asset.view')) throw new AppError('forbidden', 'You do not have permission to do this.');
    const { code } = z.object({ code: z.string().max(80) }).parse(req.params);
    return reply.type('image/svg+xml').header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:").send(await codeLabel(ctx, code));
  }));
}
