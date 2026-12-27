import { and, eq, sql } from 'drizzle-orm';
import { approvalFor, type ApprovalRule, orderTotal, type OrderStatus } from '../../../shared/purchasing';
import { scoped, type Ctx } from '../../core/context';
import { personRefs } from '../../core/people';
import { can } from '../../core/permissions';
import { permissionsOf } from '../../core/visibility';
import { memberships, organizations } from '../../db/schema/org';
import { purchaseOrderLines, purchaseOrders } from '../../db/schema/purchaseorders';
import { roles } from '../../db/schema/roles';
import { notify } from '../notifications/notify';

type Order = typeof purchaseOrders.$inferSelect;

/** By their role, or because a rule ever sent them an order. The section is there for them whatever else they may do. */
export const approvesOrders = async (ctx: Ctx): Promise<boolean> => can(ctx, 'purchaseorder.approve') || (await ctx.db.$count(purchaseOrders, and(scoped(ctx, purchaseOrders), sql`${ctx.userId}::uuid = any(${purchaseOrders.approverIds})`))) > 0;

export const aboutOrder = (o: Pick<Order, 'id' | 'number' | 'title'>) => ({ subjectType: 'purchaseorder' as const, subjectId: o.id, title: o.title, number: o.number, path: `/purchaseorders/${o.id}` });

async function whoDecides(tx: Ctx, order: Order): Promise<ApprovalRule['approve'] | null> {
  const [org] = await tx.db.select({ rules: organizations.approvalRules }).from(organizations).where(eq(organizations.id, tx.orgId));
  const lines = await tx.db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, order.id));
  const found = approvalFor(org!.rules, orderTotal({ ...order, lines }));
  if (found === null || found === 'automatic') return found;
  // Nobody waits for people who have left.
  const people = await personRefs(tx, found.userIds);
  const userIds = found.userIds.filter((id) => people.get(id)?.active);
  return userIds.length ? { userIds } : null;
}

async function administrators(tx: Ctx): Promise<string[]> {
  const rows = await tx.db.select({ id: memberships.userId, role: roles }).from(memberships).innerJoin(roles, eq(roles.id, memberships.roleId)).where(and(scoped(tx, memberships), eq(memberships.status, 'active')));
  return rows.filter((r) => permissionsOf(r.role).includes('purchaseorder.approve')).map((r) => r.id);
}

/**
 * Sends a saved order to whoever decides about it, and drops any earlier decision. Call inside `inTx`.
 * Only a new order can be approved by a rule alone: what someone decided is never undone or replaced by an edit.
 */
export async function askApproval(tx: Ctx, order: Order, isNew: boolean): Promise<void> {
  const decides = await whoDecides(tx, order);
  const save = (values: Partial<Order>) => tx.db.update(purchaseOrders).set({ decidedBy: null, rejectReason: null, ...values }).where(eq(purchaseOrders.id, order.id));
  if (isNew && decides === 'automatic') return void (await save({ status: 'approved', decidedAt: tx.now(), approverIds: [] }));
  const approverIds = decides && decides !== 'automatic' ? decides.userIds : [];
  const waits = !isNew && (order.status === 'requested' || order.status === 'pending');
  const status: OrderStatus = waits ? order.status : isNew && !can(tx, 'purchaseorder.approve') ? 'requested' : 'pending';
  await save({ status, decidedAt: null, approverIds });
  // Those who were asked already know.
  const before = waits ? (order.approverIds.length ? order.approverIds : await administrators(tx)) : [];
  const now = approverIds.length ? approverIds : await administrators(tx);
  await notify(tx, 'order_approval', aboutOrder(order), now.filter((id) => !before.includes(id)));
}
