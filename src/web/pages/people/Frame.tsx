import type { ReactNode } from 'react';
import { useLocation } from 'react-router';
import { useMe } from '../../api';
import { LinkTabs } from '../../ui/LinkTabs';
import { PageHeader } from '../../ui/listpage/PageHeader';
import type { ListState } from '../../ui/listpage/state';

export type PeopleTab = 'users' | 'teams' | 'roles' | 'rotations';

/** These pages are reached both from the sidebar and from the settings, each with its own addresses. */
export function usePaths(): Record<PeopleTab, string> {
  const base = useLocation().pathname.startsWith('/settings') ? '/settings/teammates' : '';
  return { users: `${base}/users`, teams: `${base}/teams`, roles: `${base}/roles`, rotations: `${base}/rotations` };
}

export function Frame({ tab, state, searchLabel, action, children }: { tab: PeopleTab; state: ListState; searchLabel: string; action: ReactNode; children: ReactNode }) {
  const paths = usePaths();
  const { permissions } = useMe();
  const inSettings = paths.users.startsWith('/settings');
  const tabs = [
    ...(permissions.includes('people.view') ? [{ to: paths.users, label: 'Users' }] : []),
    ...(permissions.includes('team.view') ? [{ to: paths.teams, label: 'Teams' }] : []),
    ...(inSettings && permissions.includes('people.view') ? [{ to: paths.roles, label: 'Roles and Permissions' }, { to: paths.rotations, label: 'Rotations' }] : []),
  ];
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-4">
      <PageHeader title={inSettings ? 'Manage Teammates' : 'Teams / Users'} state={state} searchLabel={searchLabel} action={action} />
      <LinkTabs label="Teammates" tabs={tabs} fill={inSettings} shaded={inSettings} />
      <div key={tab} className="min-h-0 flex-1 pt-4">{children}</div>
    </div>
  );
}
