import { activityQuery, healthQuery, reportQuery } from '../../../shared/contracts/report';
import type { Server } from '../../core/server';
import { recentActivity } from './activity';
import { assetHealth } from './health';
import { runReport } from './query';

export function reportRoutes({ app, withCtx }: Server) {
  app.get('/api/v1/reports/activity', withCtx((ctx, req) => recentActivity(ctx, activityQuery.parse(req.query))));
  app.get('/api/v1/reports/health', withCtx((ctx, req) => assetHealth(ctx, healthQuery.parse(req.query))));
  app.get('/api/v1/reports', withCtx((ctx, req) => runReport(ctx, reportQuery.parse(req.query))));
}
