import { idParams } from '../../../shared/contracts/common';
import { createRotation, updateRotation } from '../../../shared/contracts/workload';
import type { Server } from '../../core/server';
import { addRotation, changeRotation, listRotations, removeRotation } from './service';

export function rotationRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/rotations', withCtx((ctx) => listRotations(ctx)));
  app.post('/api/v1/rotations', withCtx(async (ctx, req, reply) => reply.status(201).send(await addRotation(ctx, createRotation.parse(req.body)))));
  app.patch('/api/v1/rotations/:id', withCtx((ctx, req) => changeRotation(ctx, id(req), updateRotation.parse(req.body))));
  app.delete('/api/v1/rotations/:id', withCtx(async (ctx, req) => {
    await removeRotation(ctx, id(req));
    return { ok: true };
  }));
}
