import { z } from 'zod';
import { idParams } from '../../../shared/contracts/common';
import { answerField, bulkWorkOrders, calendarRange, createWorkOrder, historyQuery, setWorkOrderStatus, updateWorkOrder } from '../../../shared/contracts/workorder';
import { addOtherCost, addPartUse, addTime, changeOtherCost, changePartUse, changeTime, stopTimer } from '../../../shared/contracts/cost';
import { workloadQuery } from '../../../shared/contracts/workload';
import type { Ctx } from '../../core/context';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addOther, addPartsUsed, changeOther, changePartsUsed, editTime, logTime, readCosts, removeOther, removePartsUsed, removeTime, startTimer, stopTimerOf } from './costs';
import { workOrderHistory } from './history';
import { readProcedure, saveAnswer } from './procedure';
import {
  addWorkOrder,
  bulkChange,
  calendar,
  changeWorkOrder,
  changeWorkOrderStatus,
  getWorkOrder,
  listWorkOrders,
  removeWorkOrder,
  todoList,
} from './service';
import { unscheduledWork, workload } from './workload';

const todoQuery = z.object({
  tab: z.enum(['todo', 'done']).default('todo'),
  group: z.enum(['assigned_to_me', 'created_by_me', 'all_open', 'done']).optional(),
});

export function workOrderRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/workorders', withCtx((ctx, req) => listWorkOrders(ctx, listParams.parse(req.query))));
  app.get('/api/v1/workorders/todo', withCtx((ctx, req) => {
    const { tab, group } = todoQuery.parse(req.query);
    return todoList(ctx, tab, listParams.parse(req.query), group);
  }));
  app.get('/api/v1/workorders/calendar', withCtx((ctx, req) => calendar(ctx, calendarRange.parse(req.query), listParams.parse(req.query))));
  app.get('/api/v1/workorders/workload', withCtx((ctx, req) => workload(ctx, workloadQuery.parse(req.query), listParams.parse(req.query))));
  app.get('/api/v1/workorders/unscheduled', withCtx((ctx, req) => unscheduledWork(ctx, listParams.parse(req.query))));
  app.get('/api/v1/workorders/history', withCtx((ctx, req) => workOrderHistory(ctx, historyQuery.parse(req.query))));
  app.post('/api/v1/workorders', withCtx(async (ctx, req, reply) => reply.status(201).send(await addWorkOrder(ctx, createWorkOrder.parse(req.body)))));
  app.post('/api/v1/workorders/bulk', withCtx((ctx, req) => bulkChange(ctx, bulkWorkOrders.parse(req.body))));
  app.get('/api/v1/workorders/:id', withCtx((ctx, req) => getWorkOrder(ctx, id(req))));
  app.patch('/api/v1/workorders/:id', withCtx((ctx, req) => changeWorkOrder(ctx, id(req), updateWorkOrder.parse(req.body))));
  app.get('/api/v1/workorders/:id/procedure', withCtx((ctx, req) => readProcedure(ctx, id(req))));
  app.put('/api/v1/workorders/:id/procedure/answers/:fieldId', withCtx((ctx, req) => saveAnswer(ctx, id(req), (req.params as { fieldId: string }).fieldId, answerField.parse(req.body).value)));
  app.post('/api/v1/workorders/:id/status', withCtx((ctx, req) => changeWorkOrderStatus(ctx, id(req), setWorkOrderStatus.parse(req.body).status)));
  app.delete('/api/v1/workorders/:id', withCtx(async (ctx, req) => {
    await removeWorkOrder(ctx, id(req));
    return { ok: true };
  }));

  const ok = async (run: Promise<unknown>) => ((await run) as object | undefined) ?? { ok: true };
  app.get('/api/v1/workorders/:id/costs', withCtx((ctx, req) => readCosts(ctx, id(req))));
  app.post('/api/v1/workorders/:id/timer/start', withCtx((ctx, req) => ok(startTimer(ctx, id(req)))));
  app.post('/api/v1/workorders/:id/timer/stop', withCtx((ctx, req) => ok(stopTimerOf(ctx, id(req), stopTimer.parse(req.body ?? {}).userId))));
  /** The three kinds of entry are added, changed and removed alike. */
  function entries<A, C>(
    kind: 'time' | 'parts' | 'other',
    added: { parse(body: unknown): A },
    changed: { parse(body: unknown): C },
    run: { add(ctx: Ctx, order: string, input: A): Promise<unknown>; change(ctx: Ctx, order: string, entry: string, input: C): Promise<unknown>; remove(ctx: Ctx, order: string, entry: string): Promise<unknown> },
  ) {
    const url = `/api/v1/workorders/:id/${kind}`;
    const entry = (req: { params: unknown }) => z.object({ entry: z.uuid() }).parse(req.params).entry;
    app.post(url, withCtx(async (ctx, req, reply) => reply.status(201).send(await run.add(ctx, id(req), added.parse(req.body)))));
    app.patch(`${url}/:entry`, withCtx((ctx, req) => ok(run.change(ctx, id(req), entry(req), changed.parse(req.body)))));
    app.delete(`${url}/:entry`, withCtx((ctx, req) => ok(run.remove(ctx, id(req), entry(req)))));
  }
  entries('time', addTime, changeTime, { add: logTime, change: editTime, remove: removeTime });
  entries('parts', addPartUse, changePartUse, { add: addPartsUsed, change: changePartsUsed, remove: removePartsUsed });
  entries('other', addOtherCost, changeOtherCost, { add: addOther, change: changeOther, remove: removeOther });
}
