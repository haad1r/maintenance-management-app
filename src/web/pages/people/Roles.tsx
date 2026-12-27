import { useQueryClient } from '@tanstack/react-query';
import { Lock, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { createRole, type Role } from '@shared/contracts/role';
import type { Page } from '@shared/filters';
import { ACTIONS, type Action, ENTITIES, type Entity, type Permission, ROLE_PRESETS, SPECIAL_PERMISSIONS } from '@shared/permissions';
import { api, ApiError, messageOf, refresh, useCan, useMe } from '../../api';
import { Button, Checkbox, Select, TextArea } from '../../ui/controls';
import { Detail, Facts, LongText, Section } from '../../ui/detail/Detail';
import { type Kind, useSaved } from '../../ui/detail/record';
import { EmptyState, ErrorState, Skeleton } from '../../ui/display';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { useKeepList, useListState } from '../../ui/listpage/state';
import { DetailsOver } from '../../ui/listpage/TablePane';
import { Dialog } from '../../ui/overlays';
import { useToast } from '../../ui/toast';
import { Frame, usePaths } from './Frame';
import { useRoles } from './Users';

const kindAt = (path: string): Kind => ({ entity: 'role', name: 'Role', path, resource: 'roles' });

const RECORDS: Record<Entity, string> = { workorder: 'Work Orders', request: 'Requests', asset: 'Assets', part: 'Parts', meter: 'Meters', location: 'Locations', category: 'Categories', vendor: 'Vendors', team: 'Teams', procedure: 'Procedures', template: 'Work Order Templates', purchaseorder: 'Purchase Orders', automation: 'Automations', plan: 'Maintenance Plans', customer: 'Customers', quote: 'Quotes' };
const DOING: Record<Action, string> = { view: 'View', create: 'Create', edit_own: 'Edit own', edit_any: 'Edit any', delete_own: 'Delete own', delete_any: 'Delete any' };
const SPECIAL: Record<(typeof SPECIAL_PERMISSIONS)[number], string> = {
  'workorder.change_status': 'Change the status of work orders',
  'asset.change_status': 'Change the status of assets',
  'meter.record': 'Record meter readings',
  'cost.view': 'See what parts and work cost',
  'comment.create': 'Comment on work orders',
  'message.use': 'Read and write messages',
  'request.decide': 'See everyone’s requests, and approve or decline them',
  'purchaseorder.approve': 'Approve, reject and complete purchase orders',
  'portal.manage': 'Set up request portals',
  'people.view': 'See the list of users and roles',
  'people.manage': 'Invite, edit and deactivate users',
  'role.manage': 'Create and edit roles',
  'org.manage': 'Change the organization’s settings',
};

/** Every permission as a tick box. Without `onChange` it only shows them. */
function PermissionGrid({ value, onChange }: { value: Permission[]; onChange?: (v: Permission[]) => void }) {
  const mine = useMe().permissions;
  const set = (p: Permission, on: boolean) => {
    const [entity, action] = p.split('.') as [Entity, Action];
    const view = `${entity}.view` as Permission;
    // Nothing else is of use without seeing the records.
    if (on) onChange!([...new Set([...value, p, ...(ENTITIES.includes(entity) && mine.includes(view) ? [view] : [])])]);
    else onChange!(value.filter((v) => v !== p && !(action === 'view' && ENTITIES.includes(entity) && v.startsWith(`${entity}.`))));
  };
  const box = (p: Permission, label: string, hideLabel: boolean) => <Checkbox label={label} hideLabel={hideLabel} checked={value.includes(p)} disabled={!onChange || !mine.includes(p)} onChange={(on) => set(p, on)} />;
  return (
    <div className="flex flex-col gap-6">
      <div className="max-md:overflow-x-auto">
      <table className="w-full text-left max-md:min-w-[460px]">
        <thead><tr className="text-[13px] text-muted"><th scope="col" className="py-2 font-medium">Records</th>{ACTIONS.map((a) => <th key={a} scope="col" className="px-1 py-2 text-center font-medium">{DOING[a]}</th>)}</tr></thead>
        <tbody>
          {ENTITIES.map((e) => (
            <tr key={e} className="border-t border-line">
              <th scope="row" className="py-3 font-normal">{RECORDS[e]}</th>
              {ACTIONS.map((a) => <td key={a} className="text-center">{box(`${e}.${a}`, `${RECORDS[e]}: ${DOING[a]}`, true)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <div className="flex flex-col gap-3">{SPECIAL_PERMISSIONS.map((p) => <span key={p}>{box(p, SPECIAL[p], false)}</span>)}</div>
    </div>
  );
}

function RoleTable({ title, roles, empty }: { title: string; roles: Role[]; empty: string }) {
  const { roles: path } = usePaths();
  const keep = useKeepList();
  const head = 'h-14 border-b border-line px-4 font-medium text-muted';
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">{title}</h2>
      {!roles.length ? <p className="text-[13px] text-muted">{empty}</p> : (
        <div className="rounded border border-line max-md:shrink-0 max-md:overflow-x-auto">
          <table aria-label={title} className="w-full max-md:min-w-[640px] table-fixed border-separate border-spacing-0 text-left [&_tbody_tr:last-child_td]:border-b-0">
            <thead><tr><th scope="col" className={`${head} w-[250px]`}>Name</th><th scope="col" className={`${head} w-[150px]`}>Users Assigned</th><th scope="col" className={head}>Description</th></tr></thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id} className="*:h-14 *:border-b *:border-line *:px-4">
                  <td><Link to={keep(`${path}/${r.id}`)} className="hover:underline">{r.name}</Link></td>
                  <td>{r.userCount}</td>
                  <td className="truncate text-[13px] text-muted">{r.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function Roles() {
  const { roles: path } = usePaths();
  const navigate = useNavigate();
  const canManage = useCan('role.manage');
  const state = useListState({ key: 'roles', filters: [], sorts: [{ value: 'name', label: 'Name' }], defaultSort: 'name:asc', views: ['table'] });
  const { data, error, refetch } = useRoles();
  const found = (data?.items ?? []).filter((r) => `${r.name} ${r.description}`.toLowerCase().includes(state.q.toLowerCase()));
  return (
    <Frame tab="roles" state={state} searchLabel="Search Roles and Permissions" action={canManage && <Button icon={<Lock size={16} aria-hidden />} onClick={() => void navigate(`${path}/create`)}>New role</Button>}>
      <DetailsOver path={path}>
        {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : (
          <div className="flex h-full flex-col gap-9 overflow-y-auto">
            <RoleTable title="Default Roles" roles={found.filter((r) => r.preset)} empty="No default roles match your search." />
            <RoleTable title="Custom Roles" roles={found.filter((r) => !r.preset)} empty={state.q ? 'No custom roles match your search.' : 'No custom roles yet.'} />
          </div>
        )}
      </DetailsOver>
    </Frame>
  );
}

function DeleteRole({ role, onClose }: { role: Role; onClose(): void }) {
  const { roles: path } = usePaths();
  const roles = useRoles();
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [target, setTarget] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const remove = async () => {
    setPending(true);
    setError('');
    try {
      await api(`/roles/${role.id}`, { method: 'DELETE', body: target ? { reassignToRoleId: target } : {} });
      onClose();
      await navigate(path, { replace: true });
      refresh(client, 'role');
      toast('Role deleted');
    } catch (err) {
      setError((err instanceof ApiError && err.fields.reassignToRoleId) || messageOf(err));
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={`Delete ${role.name}?`} footer={
      <>
        <Button variant="text" onClick={onClose}>Cancel</Button>
        <Button variant="danger" pending={pending} onClick={() => void remove()}>Delete</Button>
      </>
    }>
      <Select label="Give its people this role" value={target} onChange={setTarget} error={error || undefined} placeholder="Choose a role" options={(roles.data?.items ?? []).filter((r) => r.id !== role.id).map((r) => ({ value: r.id, label: r.name }))} />
    </Dialog>
  );
}

function RoleDetail({ role }: { role: Role }) {
  const { roles: path } = usePaths();
  const { permissions } = useMe();
  const [deleting, setDeleting] = useState(false);
  const canChange = !role.preset && permissions.includes('role.manage') && role.permissions.every((p) => permissions.includes(p));
  return (
    <Detail title={role.name} editPath={canChange ? `${path}/${role.id}/edit` : undefined} menu={canChange ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}>
      <LongText title="Description" text={role.description} />
      <Facts items={[['Users Assigned', String(role.userCount)]]} />
      <Section title="Permissions"><PermissionGrid value={role.permissions} /></Section>
      {deleting && <DeleteRole role={role} onClose={() => setDeleting(false)} />}
    </Detail>
  );
}

const valuesOf = (r: Role) => ({ name: r.name, description: r.description, permissions: r.permissions });

export function RoleForm({ record }: { record?: Role }) {
  const { roles: path } = usePaths();
  const mine = useMe().permissions;
  const navigate = useNavigate();
  const keep = useKeepList();
  const form = useRecordForm({
    start: record ? valuesOf(record) : { name: '', description: '', permissions: ROLE_PRESETS.full_user.permissions.filter((p) => mine.includes(p)) },
    version: record?.version,
    labels: { name: 'Name', description: 'Description', permissions: 'Permissions' },
    toInput: (v) => v,
    schema: createRole,
    save: (body) => api<Role>(record ? `/roles/${record.id}` : '/roles', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const r = (await api<Page<Role>>('/roles')).items.find((i) => i.id === record!.id);
      if (!r) throw new ApiError('not_found', 'This role was deleted.');
      return { values: valuesOf(r), version: r.version };
    },
    onSaved: useSaved(kindAt(path), !record),
  });
  const { values: v, set, errors: e } = form;
  return (
    <RecordForm form={form} title={record ? 'Edit Role' : 'New Role'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `${path}/${record.id}` : path))}>
      <TitleInput label="Name" placeholder="Enter Role Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <TextArea label="Description" placeholder="Who is this role for?" value={v.description} onChange={(x) => set('description', x)} error={e.description} />
      <div className="flex flex-col gap-2"><span className="font-semibold">Permissions</span><PermissionGrid value={v.permissions} onChange={(x) => set('permissions', x)} /></div>
    </RecordForm>
  );
}

export function OneRole({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  const { data, error, refetch } = useRoles();
  if (!data) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />;
  const role = data.items.find((r) => r.id === id);
  if (!role) return <EmptyState icon={Lock} title="This role is not available. It may have been deleted." />;
  return edit && !role.preset ? <RoleForm key={id} record={role} /> : <RoleDetail key={id} role={role} />;
}
