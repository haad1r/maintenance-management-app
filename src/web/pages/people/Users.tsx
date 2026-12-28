import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { EllipsisVertical, Plus, User } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { createInvites, type Invite, type Person, updatePerson } from '@shared/contracts/people';
import type { Role } from '@shared/contracts/role';
import type { Page } from '@shared/filters';
import { amountToCents, centsToAmount } from '@shared/money';
import { api, ApiError, messageOf, refresh, useCan, useMe } from '../../api';
import { useFormat, useMoney } from '../../format';
import { Button, Checkbox, IconButton, Input, RadioGroup, Select, TextArea } from '../../ui/controls';
import { Detail, Facts, Loaded, teamList } from '../../ui/detail/Detail';
import { type Kind, useSaved } from '../../ui/detail/record';
import { Avatar, solidClass, ErrorState, Skeleton } from '../../ui/display';
import { RecordForm } from '../../ui/form/RecordForm';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { cx } from '../../ui/cx';
import { type Column, DataTable } from '../../ui/listpage/DataTable';
import { useKeepList, useListState } from '../../ui/listpage/state';
import { DetailsOver } from '../../ui/listpage/TablePane';
import { Dialog, Menu, type MenuItem } from '../../ui/overlays';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, listUrl, type PickItem, teamSource } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { useEmailsQueued } from '../../shell/EmailProblemBar';
import { Frame, usePaths } from './Frame';

const kindAt = (path: string): Kind => ({ entity: 'membership', name: 'User', path, resource: 'people' });
export const useRoles = () => useQuery({ queryKey: ['roles'], queryFn: () => api<Page<Role>>('/roles') });

/** Asks for, or takes away, someone's access. */
function StatusDialog({ person, onClose }: { person: Person; onClose(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const leaving = person.status === 'active';
  const save = async () => {
    setPending(true);
    try {
      await api(`/people/${person.id}/${leaving ? 'deactivate' : 'reactivate'}`, { method: 'POST' });
      refresh(client, 'membership');
      toast(`${person.name} ${leaving ? 'deactivated' : 'reactivated'}`);
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={`${leaving ? 'Deactivate' : 'Reactivate'} ${person.name}?`}
      description={leaving ? 'They are signed out and can no longer sign in. Their work orders and comments stay.' : 'They can sign in again, with the role they had.'}
      footer={
        <>
          <Button variant="text" onClick={onClose}>Cancel</Button>
          <Button variant={leaving ? 'danger' : 'primary'} pending={pending} onClick={() => void save()}>{leaving ? 'Deactivate' : 'Reactivate'}</Button>
        </>
      }>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </Dialog>
  );
}

function InviteDialog({ onClose }: { onClose(): void }) {
  const roles = useRoles();
  const { permissions } = useMe();
  const client = useQueryClient();
  const toast = useToast();
  const [emails, setEmails] = useState('');
  const [roleId, setRoleId] = useState('');
  const [teams, setTeams] = useState<PickItem[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const send = async () => {
    const list = emails.split(/[\s,;]+/).filter(Boolean);
    const checked = createInvites.safeParse({ emails: list, roleId, teamIds: idsOf(teams) });
    if (!checked.success) {
      const found: Record<string, string> = {};
      for (const { path, message } of checked.error.issues) {
        found[String(path[0])] ??= path[0] === 'roleId' ? 'Choose a role.' : path.length > 1 ? `${list[path[1] as number]}: ${message}` : message;
      }
      return setErrors(found);
    }
    setPending(true);
    setErrors({});
    try {
      const { total } = await api<Page<Invite>>('/people/invites', { method: 'POST', body: checked.data });
      refresh(client, 'invite');
      toast(total === 1 ? 'Invitation created' : `${total} invitations created`);
      onClose();
    } catch (err) {
      const fields = err instanceof ApiError ? err.fields : {};
      setErrors(Object.keys(fields).length ? fields : { form: messageOf(err) });
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title="Invite Users" footer={
      <>
        <Button variant="text" onClick={onClose}>Cancel</Button>
        <Button pending={pending} onClick={() => void send()}>Invite</Button>
      </>
    }>
      <div className="flex flex-col gap-4">
        <TextArea label="Email addresses" hint="Separate several with commas or new lines." rows={3} value={emails} onChange={setEmails} error={errors.emails} />
        <Select label="Role" value={roleId} onChange={setRoleId} error={errors.roleId} placeholder="Choose a role"
          options={(roles.data?.items ?? []).filter((r) => r.permissions.every((p) => permissions.includes(p))).map((r) => ({ value: r.id, label: r.name }))} />
        <RecordPicker label="Teams" source={teamSource} multiple value={teams} onChange={setTeams} error={errors.teamIds} />
        {errors.form && <p role="alert" className="text-danger">{errors.form}</p>}
      </div>
    </Dialog>
  );
}

/** For people brought over from a file, who have not chosen a password yet. */
function SignInEmailsDialog({ onClose }: { onClose(): void }) {
  const queued = useEmailsQueued();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const send = async () => {
    setPending(true);
    try {
      const { sent } = await api<{ sent: number }>('/people/sign-in-emails', { method: 'POST', body: {} });
      await queued(sent ? `Sign-in emails sent to ${sent} ${sent === 1 ? 'person' : 'people'}` : 'Everyone here has already chosen a password.');
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title="Send sign-in emails?"
      description="Everyone here who has not chosen a password yet, such as people brought over from a file, gets an email with a link to choose one. The link works for 7 days, and a newer one replaces it."
      footer={
        <>
          <Button variant="text" onClick={onClose}>Cancel</Button>
          <Button pending={pending} onClick={() => void send()}>Send</Button>
        </>
      }>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </Dialog>
  );
}

type Row = { id: string; name: string } & ({ person: Person; invite?: undefined } | { invite: Invite; person?: undefined });

export function Users() {
  const { users: path } = usePaths();
  const canManage = useCan('people.manage');
  const client = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const keep = useKeepList();
  const { dayOf, today, day } = useFormat();
  const [inviting, setInviting] = useState(false);
  const [changing, setChanging] = useState<Person | null>(null);
  const [everyone, setEveryone] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const state = useListState({ key: 'people', filters: [], sorts: [{ value: 'name', label: 'Full Name' }, { value: 'role', label: 'Role' }, { value: 'lastVisitAt', label: 'Last Visit' }], defaultSort: 'name:asc', views: ['table'] });
  const query = { q: state.q, filter: everyone ? [] : [{ field: 'status', op: 'in' as const, values: ['active'] }], sort: state.sort, limit: state.limit, offset: (state.page - 1) * state.limit };
  const people = useQuery({ queryKey: ['people', 'table', query], queryFn: () => api<Page<Person>>(listUrl('/people', query)), placeholderData: keepPreviousData });
  const invites = useQuery({ queryKey: ['invites'], queryFn: () => api<Page<Invite>>('/people/invites'), enabled: canManage });

  const queued = useEmailsQueued();
  const act = async (action: () => Promise<unknown>, done: string, emails = false) => {
    try {
      await action();
      refresh(client, 'invite');
      if (emails) await queued(done);
      else toast(done);
    } catch (err) {
      toast(messageOf(err), 'error');
    }
  };
  const resend = (i: Invite) => act(() => api(`/people/invites/${i.id}/resend`, { method: 'POST' }), 'A new invitation was created. The earlier link no longer works.');
  const visit = (at: string | Date | null) => (at === null ? '—' : dayOf(at) === day(today()) ? 'Today' : dayOf(at));

  const columns: Column<Row>[] = [
    { key: 'name', label: 'Full Name', sort: 'name', width: 285, render: ({ name, person }) => <><Avatar size={36} name={name} src={person?.avatarUrl ?? null} /><span className="truncate pl-1">{name}{person?.active === false && <span className="text-muted"> (deactivated)</span>}</span></> },
    { key: 'role', label: 'Role', sort: 'role', width: 285, render: (r) => <span className="text-muted">{(r.person ?? r.invite).role.name}</span> },
    { key: 'teams', label: 'Teams', width: 285, render: ({ person }) => <span className="flex flex-wrap gap-1">{person?.teams.map((t) => <span key={t.id} className={cx('rounded px-2 py-px text-[12px] font-semibold', solidClass(t.colour))}>{t.name}</span>)}</span> },
    {
      key: 'lastVisitAt', label: 'Last Visit', sort: 'lastVisitAt', width: 250, render: ({ person, invite }) => (
        <span className="text-muted">
          {person ? (person.signedUp === false && person.active ? 'No password yet' : visit(person.lastVisitAt)) : <>{invite!.expired ? 'Invitation expired' : 'Didn’t join yet'}<br /><button type="button" className="text-[13px] font-semibold text-primary hover:underline" onClick={() => void resend(invite!)}>Resend Invite</button></>}
        </span>
      ),
    },
  ];
  const menuOf = ({ person, invite }: Row): MenuItem[] => {
    if (invite) return [{ label: 'Resend Invite', onSelect: () => void resend(invite) }, { label: 'Cancel Invite', danger: true, onSelect: () => void act(() => api(`/people/invites/${invite.id}`, { method: 'DELETE' }), 'Invitation cancelled') }];
    return [
      { label: 'View Profile', onSelect: () => void navigate(keep(`${path}/${person.id}`)) },
      ...(canManage ? [
        { label: 'Edit', onSelect: () => void navigate(keep(`${path}/${person.id}/edit`)) },
        ...(person.active && person.signedUp === false ? [{ label: 'Send Sign-in Email', onSelect: () => void act(() => api('/people/sign-in-emails', { method: 'POST', body: { ids: [person.id] } }), `Sign-in email sent to ${person.name}`, true) }] : []),
        person.active ? { label: 'Deactivate', danger: true, onSelect: () => setChanging(person) } : { label: 'Reactivate', onSelect: () => setChanging(person) },
      ] : []),
    ];
  };

  let table;
  if (!people.data) table = people.error ? <ErrorState error={people.error} onRetry={() => void people.refetch()} /> : <Skeleton />;
  else {
    const { items, total } = people.data;
    const waiting = (invites.data?.items ?? []).filter((i) => i.email.includes(state.q.toLowerCase()));
    // Invited people are not members yet, so they follow the last page of members.
    const isLast = state.page * state.limit >= total;
    const rows: Row[] = [...items.map((p) => ({ id: p.id, name: p.name, person: p })), ...(isLast ? waiting.map((i) => ({ id: i.id, name: i.email, invite: i })) : [])];
    const from = (state.page - 1) * state.limit + 1;
    table = (
      <DataTable<Row> divided={false} noun="users" columns={columns} rows={rows} total={total} sort={state.sort} page={state.page} limit={state.limit} linkTo={(r) => (r.person ? keep(`${path}/${r.id}`) : undefined)}
        onSort={state.setSort} onPage={state.setPage} onLimit={state.setLimit} actions={(r) => <Menu label={`Actions for ${r.name}`} items={menuOf(r)} trigger={<IconButton label={`Actions for ${r.name}`}><EllipsisVertical size={18} aria-hidden /></IconButton>} />}
        bar={
          <div className="flex h-10 items-center justify-between border-b border-line px-4 text-muted max-md:h-auto max-md:flex-wrap max-md:gap-x-4 max-md:gap-y-1 max-md:py-2">
            <p role="status">{total ? `Showing ${from} - ${from + items.length - 1} of ${total} users` : 'No users'}{waiting.length > 0 && `, ${waiting.length} invited`}</p>
            {canManage && <Checkbox label="Show deactivated" checked={everyone} onChange={(on) => {
              setEveryone(on);
              state.setPage(1);
            }} />}
          </div>
        } />
    );
  }
  return (
    <Frame tab="users" state={state} searchLabel="Search Users" action={canManage && <span className="flex gap-2"><Button variant="outline" onClick={() => setEmailing(true)}>Send Sign-in Emails</Button><Button icon={<Plus size={17} aria-hidden />} onClick={() => setInviting(true)}>Invite Users</Button></span>}>
      <DetailsOver path={path}>{table}</DetailsOver>
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
      {emailing && <SignInEmailsDialog onClose={() => setEmailing(false)} />}
      {changing && <StatusDialog person={changing} onClose={() => setChanging(null)} />}
    </Frame>
  );
}

const VISIBILITY = { default: 'Same as the organization', full: 'All work orders', limited: 'Only their own and their teams’' };

function UserDetail({ person }: { person: Person }) {
  const { users: path } = usePaths();
  const canManage = useCan('people.manage');
  const { dateTime } = useFormat();
  const money = useMoney();
  const [changing, setChanging] = useState(false);
  const work = `/workorders?view=table&filter=${encodeURIComponent(JSON.stringify([{ field: 'assignedTo', op: 'in', values: [person.id] }]))}`;
  return (
    <Detail title={person.name} subtitle={<a href={`mailto:${person.email}`} className="text-accent hover:underline">{person.email}</a>} editPath={canManage ? `${path}/${person.id}/edit` : undefined}
      menu={canManage ? [{ label: person.active ? 'Deactivate' : 'Reactivate', danger: person.active, onSelect: () => setChanging(true) }] : []}>
      <div className="flex items-center gap-4 px-2 py-4">
        <Avatar size={72} name={person.name} src={person.avatarUrl} />
        {!person.active && <span className="text-muted">Deactivated</span>}
      </div>
      <Facts items={[
        ['Role', person.role.name],
        ['Last Visit', person.lastVisitAt ? dateTime(person.lastVisitAt) : 'Never'],
        ['Work Order Visibility', canManage && VISIBILITY[person.visibility ?? 'default']],
        ['Hourly Rate', person.hourlyRateCents !== null && money(person.hourlyRateCents)],
        ['Teams', teamList(person.teams)],
        ['Work Orders', <Link to={work} className="text-accent hover:underline">See what is assigned to them</Link>],
      ]} />
      {changing && <StatusDialog person={person} onClose={() => setChanging(false)} />}
    </Detail>
  );
}

const valuesOf = (p: Person) => ({ roleId: p.role.id, visibility: p.visibility ?? ('default' as const), rate: centsToAmount(p.hourlyRateCents), schedulable: p.schedulable });

function UserForm({ person }: { person: Person }) {
  const { users: path } = usePaths();
  const navigate = useNavigate();
  const keep = useKeepList();
  const roles = useRoles();
  const seesMoney = useCan('cost.view');
  const form = useRecordForm({
    start: valuesOf(person) as { roleId: string; visibility: keyof typeof VISIBILITY; rate: string; schedulable: boolean },
    version: person.version,
    labels: { roleId: 'Role', visibility: 'Work Order Visibility', rate: 'Hourly Rate', schedulable: 'Workload' },
    inputs: { rate: ['hourlyRateCents'] },
    toInput: (v) => ({ roleId: v.roleId, schedulable: v.schedulable, visibility: v.visibility === 'default' ? null : v.visibility, ...(seesMoney ? { hourlyRateCents: amountToCents(v.rate) } : {}) }),
    schema: updatePerson.omit({ version: true }),
    save: (body) => api<Person>(`/people/${person.id}`, { method: 'PATCH', body }),
    latest: async () => {
      const p = await api<Person>(`/people/${person.id}`);
      return { values: valuesOf(p), version: p.version };
    },
    onSaved: useSaved(kindAt(path), false),
  });
  const { values: v, set, errors: e } = form;
  return (
    <RecordForm form={form} title={`Edit ${person.name}`} action="Update" back onCancel={() => void navigate(keep(`${path}/${person.id}`))}>
      <Select label="Role" value={v.roleId} onChange={(x) => set('roleId', x)} error={e.roleId} options={(roles.data?.items ?? [person.role]).map((r) => ({ value: r.id, label: r.name }))} />
      <div className="flex flex-col gap-1.5">
        <span className="font-semibold">Work Order Visibility</span>
        <RadioGroup label="Work Order Visibility" value={v.visibility} onChange={(x) => set('visibility', x)} options={(Object.keys(VISIBILITY) as (keyof typeof VISIBILITY)[]).map((k) => ({ value: k, label: VISIBILITY[k] }))} />
      </div>
      <Checkbox label="Show in the Workload View" checked={v.schedulable} onChange={(x) => set('schedulable', x)} />
      {seesMoney && <Input label="Hourly Rate" inputMode="decimal" placeholder="0.00" hint="Used for the cost of time recorded from now on." value={v.rate} onChange={(x) => set('rate', x)} error={e.hourlyRateCents} />}
    </RecordForm>
  );
}

export function OneUser({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  const { users: path } = usePaths();
  return <Loaded<Person> key={id} editing={edit} kind={kindAt(path)} id={id} icon={User}>{(person) => (edit ? <UserForm person={person} /> : <UserDetail person={person} />)}</Loaded>;
}
