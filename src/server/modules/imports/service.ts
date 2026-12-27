import type { z } from 'zod';
import { IMPORTS, type importInput, type ImportKind, type ImportResult } from '../../../shared/imports';
import type { Permission } from '../../../shared/permissions';
import { inTx, type Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import { publish } from '../../core/events';
import { requirePermission } from '../../core/permissions';
import { invalid } from '../../core/records';
import type { SubjectType } from '../../db/schema/activity';
import { readAssets, readLocations } from './places';
import { Sheet } from './sheet';
import { readParts, readVendors } from './stock';
import { readUsers } from './users';
import { readWorkOrders } from './work';

/** Reads and checks the whole file. What it returns saves it, and says what else was made along the way. */
type Reader = (tx: Ctx, sheet: Sheet) => Promise<() => Promise<string[]>>;
const KINDS: Record<ImportKind, { read: Reader; subject: SubjectType; needs: Permission[] }> = {
  users: { read: readUsers, subject: 'membership', needs: ['people.manage'] },
  locations: { read: readLocations, subject: 'location', needs: ['location.create', 'location.edit_any'] },
  vendors: { read: readVendors, subject: 'vendor', needs: ['vendor.create', 'vendor.edit_any'] },
  parts: { read: readParts, subject: 'part', needs: ['part.create', 'part.edit_any'] },
  assets: { read: readAssets, subject: 'asset', needs: ['asset.create', 'asset.edit_any'] },
  workorders: { read: readWorkOrders, subject: 'workorder', needs: ['workorder.create', 'workorder.edit_any'] },
};

/** Undoes everything that was written, and carries what was found out. */
class NotSaved extends Error {
  constructor(readonly result: ImportResult) {
    super('This import was not saved.');
  }
}

/** Checking does the same as importing and then takes it back, so that what it promises is what happens. */
export async function runImport(ctx: Ctx, { kind, rows, columns, dayFirst }: z.output<typeof importInput>, save: boolean): Promise<ImportResult> {
  const { read, subject, needs } = KINDS[kind];
  for (const p of ['org.manage', ...needs] as Permission[]) requirePermission(ctx, p);
  if ('unitCost' in columns || 'hourlyRate' in columns) requirePermission(ctx, 'cost.view');
  if (kind === 'workorders' && ctx.visibility !== 'full') throw new AppError('forbidden', 'Only someone who sees all work orders can import them.');
  const missing = IMPORTS[kind].fields.filter((f) => f.required && columns[f.key] === undefined);
  if (missing.length) throw invalid('columns', `Choose the column for ${missing.map((f) => f.label).join(' and ')}.`);

  try {
    return await inTx(ctx, async (tx) => {
      const sheet = new Sheet(kind, rows, columns, dayFirst, ctx.timeZone);
      const write = await read(tx, sheet);
      if (sheet.problems) throw new NotSaved(sheet.result());
      const alsoMade = await write();
      const result = sheet.result();
      if (!save) throw new NotSaved(result);
      // Screens fetch whole lists again, so one event for each kind is enough.
      if (result.created + result.updated) for (const s of [subject, ...alsoMade] as SubjectType[]) publish(tx, { type: 'imported', subjectType: s, subjectId: ctx.orgId });
      return result;
    });
  } catch (err) {
    if (err instanceof NotSaved) return err.result;
    throw err;
  }
}
