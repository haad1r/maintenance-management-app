import { EllipsisVertical, Plus, Trash2, Users as UsersIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { createTeam, type Team } from '@shared/contracts/people';
import { api, useCan, useMe } from '../../api';
import { Button, Checkbox, IconButton, TextArea } from '../../ui/controls';
import { DeleteDialog } from '../../ui/detail/DeleteDialog';
import { Detail, Loaded, LongText, Section } from '../../ui/detail/Detail';
import { type Kind, useMay, useSaved } from '../../ui/detail/record';
import { Avatar, EmptyState, ErrorState, Person, Skeleton } from '../../ui/display';
import { ColourPicker } from '../../ui/form/fields';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { useKeepList, useListState } from '../../ui/listpage/state';
import { DetailsOver } from '../../ui/listpage/TablePane';
import { LoadMore } from '../../ui/LoadMore';
import { Menu } from '../../ui/overlays';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { personItem, personSource } from '../../ui/pickers/sources';
import { usePages } from '../../ui/usePages';
import { Frame, usePaths } from './Frame';

const kindAt = (path: string): Kind => ({ entity: 'team', name: 'Team', path, resource: 'teams' });

/** A team's own administrators may change it, whatever their role. */
function useTeamRights() {
  const may = useMay();
  const me = useMe().user.id;
  const manages = useCan('people.manage');
  const own = (t: Team) => ({ createdBy: t.createdBy ? { id: t.createdBy } : null });
  const leads = (t: Team) => t.members.some((m) => m.id === me && m.isAdmin);
  return {
    edit: (t: Team) => may('team', 'edit', own(t)) || leads(t),
    members: (t: Team) => manages || leads(t) || t.createdBy === me,
    remove: (t: Team) => may('team', 'delete', own(t)),
  };
}

function TeamTable({ title, teams }: { title: string; teams: Team[] }) {
  const { teams: path } = usePaths();
  const keep = useKeepList();
  const navigate = useNavigate();
  const rights = useTeamRights();
  const [deleting, setDeleting] = useState<Team | null>(null);
  if (!teams.length) return null;
  const head = 'h-14 border-b border-line px-4 font-medium text-muted';
  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-semibold">{title} ({teams.length})</h2>
      <div className="rounded border border-line max-md:shrink-0 max-md:overflow-x-auto">
        <table aria-label={title} className="w-full max-md:min-w-[760px] table-fixed border-separate border-spacing-0 text-left [&_tbody_tr:last-child_td]:border-b-0">
          <thead><tr><th scope="col" className={head}>Name</th><th scope="col" className={head}>Administrator</th><th scope="col" className={head}>Members</th><th scope="col" className={`${head} w-16`}><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {teams.map((t) => {
              const admins = t.members.filter((m) => m.isAdmin);
              return (
                <tr key={t.id} className="*:h-16 *:border-b *:border-line *:px-4">
                  <td><Link to={keep(`${path}/${t.id}`)} className="flex items-center gap-4 hover:underline"><Avatar size={48} name={t.name} src={null} colour={t.colour} /><span className="truncate">{t.name}</span></Link></td>
                  <td>{admins[0] ? <span className="flex items-center gap-2"><Person person={admins[0]} size={36} />{admins.length > 1 && <span className="text-muted">+{admins.length - 1}</span>}</span> : '—'}</td>
                  <td className="text-muted">
                    <span className="flex items-center">
                      {t.members.slice(0, 5).map((m) => <span key={m.id} title={m.name} className="-ml-1 rounded-full bg-white first:ml-0"><Avatar size={16} name={m.name} src={m.avatarUrl} /></span>)}
                      <span className="pl-3 text-[13px]">{t.memberCount} {t.memberCount === 1 ? 'Member' : 'Members'}</span>
                    </span>
                  </td>
                  <td>
                    <Menu label={`Actions for ${t.name}`} trigger={<IconButton label={`Actions for ${t.name}`}><EllipsisVertical size={18} aria-hidden /></IconButton>} items={[
                      { label: 'View Team', onSelect: () => void navigate(keep(`${path}/${t.id}`)) },
                      ...(rights.edit(t) ? [{ label: 'Edit', onSelect: () => void navigate(keep(`${path}/${t.id}/edit`)) }] : []),
                      ...(rights.remove(t) ? [{ label: 'Delete', danger: true, onSelect: () => setDeleting(t) }] : []),
                    ]} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {deleting && <DeleteDialog kind={kindAt(path)} record={deleting} open onClose={() => setDeleting(null)} description="Its members stay, and work assigned to it keeps its name." />}
    </section>
  );
}

export function Teams() {
  const { teams: path } = usePaths();
  const me = useMe().user.id;
  const navigate = useNavigate();
  const canCreate = useCan('team.create');
  const state = useListState({ key: 'teams', filters: [], sorts: [{ value: 'name', label: 'Name' }], defaultSort: 'name:asc', views: ['table'] });
  const list = usePages<Team>(['teams', 'list'], '/teams', { q: state.q, sort: state.sort }, 100);
  const isMine = (t: Team) => t.members.some((m) => m.id === me);
  return (
    <Frame tab="teams" state={state} searchLabel="Search Teams" action={canCreate && <Button icon={<Plus size={17} aria-hidden />} onClick={() => void navigate(`${path}/create`)}>Create Team</Button>}>
      <DetailsOver path={path}>
        {list.error && !list.data ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : !list.data ? <Skeleton /> : !list.items.length ? <EmptyState icon={UsersIcon} title={state.q ? 'No teams match your search.' : 'No teams yet.'} /> : (
          <div className="flex h-full flex-col gap-10 overflow-y-auto">
            <TeamTable title="My Teams" teams={list.items.filter(isMine)} />
            <TeamTable title="Other Teams" teams={list.items.filter((t) => !isMine(t))} />
            <LoadMore list={list} />
          </div>
        )}
      </DetailsOver>
    </Frame>
  );
}

function MemberList({ members }: Pick<Team, 'members'>) {
  if (!members.length) return <p className="text-muted">Nobody yet.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {members.map((m) => <li key={m.id} className="flex items-center gap-3"><Person person={m} size={28} />{m.isAdmin && <span className="text-[13px] text-muted">Team administrator</span>}</li>)}
    </ul>
  );
}

function TeamDetail({ team }: { team: Team }) {
  const { teams: path } = usePaths();
  const rights = useTeamRights();
  const [deleting, setDeleting] = useState(false);
  return (
    <Detail title={team.name} editPath={rights.edit(team) ? `${path}/${team.id}/edit` : undefined}
      menu={rights.remove(team) ? [{ label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setDeleting(true) }] : []}>
      <LongText title="Description" text={team.description} />
      <Section title={`Members (${team.memberCount})`}>
        <MemberList members={team.members} />
      </Section>
      <DeleteDialog kind={kindAt(path)} record={team} open={deleting} onClose={() => setDeleting(false)} description="Its members stay, and work assigned to it keeps its name." />
    </Detail>
  );
}

const valuesOf = (t: Team) => ({ name: t.name, description: t.description, colour: t.colour, members: t.members.map(personItem), admins: t.members.filter((m) => m.isAdmin).map((m) => m.id) });

export function TeamForm({ record }: { record?: Team }) {
  const { teams: path } = usePaths();
  const { user } = useMe();
  const navigate = useNavigate();
  const keep = useKeepList();
  const rights = useTeamRights();
  const myself = personItem({ id: user.id, name: user.name, avatarUrl: user.image ? `/api/v1/files/${user.image}/thumbnail` : null, active: true });
  const form = useRecordForm({
    start: record ? valuesOf(record) : { name: '', description: '', colour: 'blue', members: [myself], admins: [user.id] },
    version: record?.version,
    labels: { name: 'Name', description: 'Description', colour: 'Color', members: 'Members', admins: 'Team administrators' },
    toInput: ({ members, admins, ...rest }) => ({ ...rest, members: members.map((m) => ({ userId: m.id, isAdmin: admins.includes(m.id) })) }),
    schema: createTeam,
    save: (body) => api<Team>(record ? `/teams/${record.id}` : '/teams', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const t = await api<Team>(`/teams/${record!.id}`);
      return { values: valuesOf(t), version: t.version };
    },
    onSaved: useSaved(kindAt(path), !record),
  });
  const { values: v, set, errors: e } = form;
  return (
    <RecordForm form={form} title={record ? 'Edit Team' : 'New Team'} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `${path}/${record.id}` : path))}>
      <TitleInput label="Name" placeholder="Enter Team Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
      <TextArea label="Description" placeholder="Add a description" value={v.description} onChange={(x) => set('description', x)} error={e.description} />
      <ColourPicker label="Color" value={v.colour} onChange={(x) => set('colour', x)} />
      {record && !rights.members(record) ? (
        <Section title={`Members (${record.memberCount})`}>
          <MemberList members={record.members} />
          <p className="pt-3 text-muted">Only an Administrator or a team administrator can change who is in this team.</p>
        </Section>
      ) : (
        <>
          <RecordPicker label="Members" source={personSource} multiple value={v.members} onChange={(x) => set('members', x)} error={e.members} />
          {v.members.length > 0 && (
            <fieldset className="flex flex-col gap-2.5">
              <legend className="pb-2 font-semibold">Team administrators</legend>
              {v.members.map((m) => (
                <span key={m.id} className="flex items-center gap-2">
                  <Checkbox hideLabel label={`${m.name} is a team administrator`} checked={v.admins.includes(m.id)} onChange={(on) => set('admins', (old) => (on ? [...old, m.id] : old.filter((id) => id !== m.id)))} />
                  {m.name}
                </span>
              ))}
              <p className="text-muted">They can change this team and who is in it.</p>
            </fieldset>
          )}
        </>
      )}
    </RecordForm>
  );
}

export function OneTeam({ edit = false }: { edit?: boolean }) {
  const id = useParams().id!;
  const { teams: path } = usePaths();
  return <Loaded<Team> key={id} editing={edit} kind={kindAt(path)} id={id} icon={UsersIcon}>{(team) => (edit ? <TeamForm record={team} /> : <TeamDetail team={team} />)}</Loaded>;
}
