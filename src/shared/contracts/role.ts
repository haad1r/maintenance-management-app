import { z } from 'zod';
import { ALL_PERMISSIONS, type Permission, type RolePreset } from '../permissions';

const name = z.string().trim().min(1, 'Enter a name.').max(30, 'Use 30 characters or fewer.');
const description = z.string().trim().max(500);
const permissions = z
  .array(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]))
  .transform((list) => [...new Set(list)]);

export const createRole = z.object({ name, description: description.default(''), permissions: permissions.optional() });
export const updateRole = z.object({
  version: z.number().int(),
  name: name.optional(),
  description: description.optional(),
  permissions: permissions.optional(),
});
export const deleteRole = z.object({ reassignToRoleId: z.uuid().optional() }).default({});

export interface Role {
  id: string;
  name: string;
  description: string;
  preset: RolePreset | null;
  permissions: Permission[];
  userCount: number;
  version: number;
}
