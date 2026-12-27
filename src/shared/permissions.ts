export const ENTITIES = ['workorder', 'request', 'asset', 'part', 'meter', 'location', 'category', 'vendor', 'team', 'procedure', 'template', 'purchaseorder', 'automation', 'plan', 'customer', 'quote'] as const;
export type Entity = (typeof ENTITIES)[number];

export const ACTIONS = ['view', 'create', 'edit_own', 'edit_any', 'delete_own', 'delete_any'] as const;
export type Action = (typeof ACTIONS)[number];

export const SPECIAL_PERMISSIONS = [
  'workorder.change_status',
  'asset.change_status',
  'meter.record',
  'cost.view',
  'comment.create',
  'message.use',
  'request.decide',
  'purchaseorder.approve',
  'portal.manage',
  'people.view',
  'people.manage',
  'role.manage',
  'org.manage',
] as const;

export type Permission = `${Entity}.${Action}` | (typeof SPECIAL_PERMISSIONS)[number];

export const ALL_PERMISSIONS: Permission[] = [
  ...ENTITIES.flatMap((e) => ACTIONS.map((a): Permission => `${e}.${a}`)),
  ...SPECIAL_PERMISSIONS,
];

const ADMIN_ONLY: Permission[] = ['purchaseorder.approve', 'portal.manage', 'people.manage', 'role.manage', 'org.manage'];

export type RolePreset = 'administrator' | 'full_user' | 'requester';

export const ROLE_PRESETS: Record<RolePreset, { name: string; description: string; permissions: Permission[] }> = {
  administrator: {
    name: 'Administrator',
    description: 'Runs the organization: people, roles, settings and all records.',
    permissions: ALL_PERMISSIONS,
  },
  full_user: {
    name: 'Full User',
    description: 'Does and manages maintenance work.',
    permissions: ALL_PERMISSIONS.filter((p) => !ADMIN_ONLY.includes(p)),
  },
  requester: {
    name: 'Requester Only',
    description: 'Reports things that need attention.',
    permissions: ['request.view', 'request.create', 'request.edit_own', 'request.delete_own'],
  },
};
