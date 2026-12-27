import type { ExportRows, ExportSettings } from '../../../shared/contracts/export';
import { columnsFor, exportDef, type ExportKind, MOST_ROWS } from '../../../shared/exports';
import { resolveRange } from '../../../shared/reports';
import type { Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import { can, requirePermission } from '../../core/permissions';
import { wallClock } from '../workorders/dates';
import { exportAssets, exportAssetStatus, exportCustomers, exportLocations, exportMeters, exportMoves, exportParts, exportReadings, exportVendors } from './records';
import { exportLabour, exportRequests, exportTimeAndCosts, exportWorkOrders } from './work';
import type { Ask, Found } from './write';

const FETCH: Record<ExportKind, (ctx: Ctx, ask: Ask) => Promise<Found>> = {
  workorders: exportWorkOrders,
  assets: exportAssets,
  asset_status: exportAssetStatus,
  locations: exportLocations,
  parts: exportParts,
  part_moves: exportMoves,
  meters: exportMeters,
  meter_readings: exportReadings,
  vendors: exportVendors,
  customers: exportCustomers,
  requests: exportRequests,
  time_costs: exportTimeAndCosts,
  labour: exportLabour,
};

/** A list as rows of cells, with the columns this person chose and may see. With a `limit`, only the first ones. */
export async function exportRows(ctx: Ctx, settings: ExportSettings, limit = MOST_ROWS): Promise<ExportRows> {
  const def = exportDef(settings.kind);
  requirePermission(ctx, def.needs);
  const { from, to } = resolveRange(settings.range, wallClock(ctx.now(), ctx.timeZone).date);
  const columns = columnsFor(settings.kind, settings.procedure, can(ctx, 'cost.view')).filter((c) => !settings.columns || settings.columns.includes(c.key));
  if (!columns.length) throw new AppError('invalid', 'None of the chosen columns can be shown. Choose others.');
  const { rows, total } = await FETCH[settings.kind](ctx, { settings, from, to, limit });
  if (total > limit && limit === MOST_ROWS) {
    const most = MOST_ROWS.toLocaleString('en-US');
    throw new AppError('invalid', `This would be ${total.toLocaleString('en-US')} rows, and an export can have ${most}. Choose ${def.dated ? 'fewer days' : 'a filter'} first.`);
  }
  return { ...(def.dated ? { from, to } : { from: '', to: '' }), columns, rows: rows.slice(0, limit).map((r) => columns.map((c) => r[c.key] ?? null)), total };
}
