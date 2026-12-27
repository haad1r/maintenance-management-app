import type { Ctx } from '../../core/context';
import { changeReference, touchRecords } from '../../core/crud';
import type { Changes } from '../../db/schema/activity';
import { customers } from '../../db/schema/customers';

/** Sets whose a location or asset is. Customers list those too, so anyone editing one must load it again. */
export async function changeOwner(ctx: Ctx, from: string | null, to: string | null | undefined): Promise<Changes> {
  const changes = await changeReference(ctx, customers, 'customerId', from, to);
  if ('customerId' in changes) await touchRecords(ctx, 'customer', customers, [from, to ?? null].filter((id) => id !== null));
  return changes;
}
