import type { Entity, Permission } from '../../shared/permissions';
import type { Ctx } from './context';
import { AppError } from './errors';

type WithPermissions = Pick<Ctx, 'permissions' | 'userId'>;

const refuse = () => new AppError('forbidden', 'You do not have permission to do this.');

export const can = (ctx: WithPermissions, p: Permission): boolean => ctx.permissions.has(p);

export function requirePermission(ctx: WithPermissions, p: Permission): void {
  if (!can(ctx, p)) throw refuse();
}

/** "Any" covers every record; "own" only those this person created. */
export function requireOwnOrAny(ctx: WithPermissions, entity: Entity, action: 'edit' | 'delete', createdBy: string | null): void {
  if (can(ctx, `${entity}.${action}_any`)) return;
  if (createdBy === ctx.userId && can(ctx, `${entity}.${action}_own`)) return;
  throw refuse();
}
