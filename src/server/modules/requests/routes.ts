import { idParams } from '../../../shared/contracts/common';
import { choiceKind, createRequest, declineRequest as declineInput, updateRequest } from '../../../shared/contracts/request';
import { listParams } from '../../core/listing';
import { requirePermission } from '../../core/permissions';
import type { Server } from '../../core/server';
import { placeChoices } from './choices';
import { addRequest, changeRequest, declineRequest, getRequest, listRequests, removeRequest } from './service';

export function requestRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/requests', withCtx((ctx, req) => listRequests(ctx, listParams.parse(req.query))));
  app.get('/api/v1/requests/choices/:kind', withCtx((ctx, req) => {
    requirePermission(ctx, 'request.create');
    return placeChoices(ctx, choiceKind.parse(req.params).kind, listParams.parse(req.query));
  }));
  app.post('/api/v1/requests', withCtx(async (ctx, req, reply) => reply.status(201).send(await addRequest(ctx, createRequest.parse(req.body)))));
  app.get('/api/v1/requests/:id', withCtx((ctx, req) => getRequest(ctx, id(req))));
  app.patch('/api/v1/requests/:id', withCtx((ctx, req) => changeRequest(ctx, id(req), updateRequest.parse(req.body))));
  app.post('/api/v1/requests/:id/decline', withCtx((ctx, req) => declineRequest(ctx, id(req), declineInput.parse(req.body).reason)));
  app.delete('/api/v1/requests/:id', withCtx(async (ctx, req) => {
    await removeRequest(ctx, id(req));
    return { ok: true };
  }));
}
