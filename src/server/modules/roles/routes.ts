import { idParams } from '../../../shared/contracts/common';
import { createRole, deleteRole, updateRole } from '../../../shared/contracts/role';
import type { Server } from '../../core/server';
import { addRole, changeRole, listRoles, removeRole } from './service';

export function roleRoutes({ app, withCtx }: Server) {
  app.get('/api/v1/roles', withCtx((ctx) => listRoles(ctx)));
  app.post('/api/v1/roles', withCtx(async (ctx, req, reply) => {
    const role = await addRole(ctx, createRole.parse(req.body));
    return reply.status(201).send(role);
  }));
  app.patch('/api/v1/roles/:id', withCtx((ctx, req) => changeRole(ctx, idParams.parse(req.params).id, updateRole.parse(req.body))));
  app.delete('/api/v1/roles/:id', withCtx(async (ctx, req) => {
    await removeRole(ctx, idParams.parse(req.params).id, deleteRole.parse(req.body ?? {}).reassignToRoleId);
    return { ok: true };
  }));
}
