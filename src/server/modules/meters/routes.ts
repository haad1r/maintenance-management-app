import { z } from 'zod';
import { idParams } from '../../../shared/contracts/common';
import { addReading, createMeter, updateMeter, updateReading } from '../../../shared/contracts/meter';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { changeReading, enterReading, listReadings, removeReading } from './readings';
import { addMeter, changeMeter, getMeter, listMeters, removeMeter } from './service';

export function meterRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  const reading = (req: { params: unknown }) => z.object({ readingId: z.uuid() }).parse(req.params).readingId;
  app.get('/api/v1/meters', withCtx((ctx, req) => listMeters(ctx, listParams.parse(req.query))));
  app.post('/api/v1/meters', withCtx(async (ctx, req, reply) => reply.status(201).send(await addMeter(ctx, createMeter.parse(req.body)))));
  app.get('/api/v1/meters/:id', withCtx((ctx, req) => getMeter(ctx, id(req))));
  app.patch('/api/v1/meters/:id', withCtx((ctx, req) => changeMeter(ctx, id(req), updateMeter.parse(req.body))));
  app.delete('/api/v1/meters/:id', withCtx(async (ctx, req) => {
    await removeMeter(ctx, id(req));
    return { ok: true };
  }));
  app.get('/api/v1/meters/:id/readings', withCtx((ctx, req) => listReadings(ctx, id(req), listParams.parse(req.query))));
  app.post('/api/v1/meters/:id/readings', withCtx(async (ctx, req, reply) => reply.status(201).send(await enterReading(ctx, id(req), addReading.parse(req.body)))));
  app.patch('/api/v1/meters/:id/readings/:readingId', withCtx((ctx, req) => changeReading(ctx, id(req), reading(req), updateReading.parse(req.body))));
  app.delete('/api/v1/meters/:id/readings/:readingId', withCtx(async (ctx, req) => {
    await removeReading(ctx, id(req), reading(req));
    return { ok: true };
  }));
}
