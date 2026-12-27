import { idParams } from '../../../shared/contracts/common';
import { exportQuery, scheduleInput } from '../../../shared/contracts/export';
import type { Server } from '../../core/server';
import { addSchedule, changeSchedule, listSchedules, removeSchedule } from './schedules';
import { exportRows } from './service';

export function exportRoutes({ app, withCtx }: Server) {
  app.get('/api/v1/exports/rows', withCtx((ctx, req) => {
    const { settings, limit } = exportQuery.parse(req.query);
    return exportRows(ctx, settings, limit);
  }));
  app.get('/api/v1/exports/schedules', withCtx((ctx) => listSchedules(ctx)));
  app.post('/api/v1/exports/schedules', withCtx(async (ctx, req, reply) => reply.status(201).send(await addSchedule(ctx, scheduleInput.parse(req.body)))));
  app.patch('/api/v1/exports/schedules/:id', withCtx((ctx, req) => changeSchedule(ctx, idParams.parse(req.params).id, scheduleInput.parse(req.body))));
  app.delete('/api/v1/exports/schedules/:id', withCtx(async (ctx, req) => {
    await removeSchedule(ctx, idParams.parse(req.params).id);
    return {};
  }));
}
