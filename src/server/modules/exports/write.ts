import { and, gte, inArray, lt, lte, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { ExportSettings } from '../../../shared/contracts/export';
import type { Cell } from '../../../shared/csv';
import { addDays } from '../../../shared/recurrence';
import { scoped, type Ctx } from '../../core/context';
import type { ListParams } from '../../core/listing';
import { can } from '../../core/permissions';
import { workorders } from '../../db/schema/workorders';
import { dueInstant, wallClock } from '../workorders/dates';

export type Line = Record<string, Cell>;
export interface Found {
  rows: Line[];
  total: number;
}
export interface Ask {
  settings: ExportSettings;
  from: string;
  to: string;
  limit: number;
}

export const names = (list: { name: string }[]) => list.map((r) => r.name).join(', ');
export const money = (cents: number | null) => (cents === null ? null : cents / 100);
export const hours = (minutes: number | null) => (minutes === null ? null : Math.round((minutes / 60) * 100) / 100);
export const said = (text: string | null | undefined) => text || null;
/** For values such as `in_progress`. */
export const spoken = (value: string | null) => value && value.split('_').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
/** A moment as a spreadsheet knows one. */
export function stamp(ctx: Ctx, at: string | Date | null): string | null {
  if (!at) return null;
  const { date, time } = wallClock(new Date(at), ctx.timeZone);
  return `${date} ${time}`;
}
export const dayAndTime = (date: string | null, time: string | null) => date && (time ? `${date} ${time}` : date);

export const listAsk = ({ settings, limit }: Ask, sort: string): ListParams => ({ q: '', filter: settings.filter, sort, limit, offset: 0 });
/** Moments on the chosen days, as they were here. */
export const during = (ctx: Ctx, column: PgColumn, { from, to }: Ask): SQL =>
  and(gte(column, dueInstant(from, '00:00', ctx.timeZone)), lt(column, dueInstant(addDays(to, 1), '00:00', ctx.timeZone)))!;
export const onDays = (column: PgColumn, { from, to }: Ask): SQL => and(gte(column, from), lte(column, to))!;

/** The numbers of those work orders this person may see. */
export async function orderNumbers(ctx: Ctx, ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  if (!wanted.length || !can(ctx, 'workorder.view')) return new Map();
  const rows = await ctx.db.select({ id: workorders.id, number: workorders.number }).from(workorders).where(and(scoped(ctx, workorders), inArray(workorders.id, wanted)));
  return new Map(rows.map((r) => [r.id, `#${r.number}`]));
}
