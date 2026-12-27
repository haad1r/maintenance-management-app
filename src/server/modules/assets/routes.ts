import { createAsset, setAssetStatus, updateAsset } from '../../../shared/contracts/asset';
import { deleteTree, idParams } from '../../../shared/contracts/common';
import { listParams } from '../../core/listing';
import type { Server } from '../../core/server';
import { addAsset, assetStatusHistory, changeAsset, changeAssetStatus, getAsset, listAssets, removeAsset } from './service';

export function assetRoutes({ app, withCtx }: Server) {
  const id = (req: { params: unknown }) => idParams.parse(req.params).id;
  app.get('/api/v1/assets', withCtx((ctx, req) => listAssets(ctx, listParams.parse(req.query))));
  app.post('/api/v1/assets', withCtx(async (ctx, req, reply) => reply.status(201).send(await addAsset(ctx, createAsset.parse(req.body)))));
  app.get('/api/v1/assets/:id', withCtx((ctx, req) => getAsset(ctx, id(req))));
  app.patch('/api/v1/assets/:id', withCtx((ctx, req) => changeAsset(ctx, id(req), updateAsset.parse(req.body))));
  app.delete('/api/v1/assets/:id', withCtx(async (ctx, req) => {
    await removeAsset(ctx, id(req), deleteTree.parse(req.body ?? {}).children);
    return { ok: true };
  }));
  app.get('/api/v1/assets/:id/status', withCtx((ctx, req) => assetStatusHistory(ctx, id(req), listParams.parse(req.query))));
  app.post('/api/v1/assets/:id/status', withCtx((ctx, req) => changeAssetStatus(ctx, id(req), setAssetStatus.parse(req.body))));
}
