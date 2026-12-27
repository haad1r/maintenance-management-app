import { idParams } from '../../../shared/contracts/common';
import { createTeam, updateTeam } from '../../../shared/contracts/people';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addTeam, changeTeam, getTeam, listTeams, removeTeam } from './service';

export function teamRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/teams', withCtx((ctx, req) => listTeams(ctx, listParams.parse(req.query))));
  app.post('/api/v1/teams', withCtx(async (ctx, req, reply) => reply.status(201).send(await addTeam(ctx, createTeam.parse(req.body)))));
  app.get('/api/v1/teams/:id', withCtx((ctx, req) => getTeam(ctx, id(req))));
  app.patch('/api/v1/teams/:id', withCtx((ctx, req) => changeTeam(ctx, id(req), updateTeam.parse(req.body))));
  app.delete('/api/v1/teams/:id', withCtx(async (ctx, req) => {
    await removeTeam(ctx, id(req));
    return { ok: true };
  }));
}
