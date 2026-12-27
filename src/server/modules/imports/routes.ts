import { importInput } from '../../../shared/imports';
import type { Server } from '../../core/server';
import { runImport } from './service';

/** A file of 25 MB, with the quotes and commas that sending it adds. */
const bodyLimit = 40 * 1024 * 1024;

export function importRoutes({ app, withCtx }: Server) {
  app.post('/api/v1/imports/check', { bodyLimit }, withCtx((ctx, req) => runImport(ctx, importInput.parse(req.body), false)));
  app.post('/api/v1/imports', { bodyLimit }, withCtx((ctx, req) => runImport(ctx, importInput.parse(req.body), true)));
}
