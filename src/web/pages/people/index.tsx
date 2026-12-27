import { Navigate, type RouteObject } from 'react-router';
import { useMe } from '../../api';
import { Allowed } from '../../shell/Allowed';
import { OneRole, RoleForm, Roles } from './Roles';
import { Rotations } from './Rotations';
import { OneTeam, TeamForm, Teams } from './Teams';
import { OneUser, Users } from './Users';

const UsersOrTeams = () => (useMe().permissions.includes('people.view') ? <Users /> : <Navigate to="/teams" replace />);

const users = (path: string): RouteObject => ({ path, element: <UsersOrTeams />, children: [{ path: ':id', element: <OneUser /> }, { path: ':id/edit', element: <OneUser edit /> }] });
const teams = (path: string): RouteObject => ({
  path,
  element: <Allowed needs="team.view"><Teams /></Allowed>,
  children: [{ path: 'create', element: <TeamForm /> }, { path: ':id', element: <OneTeam /> }, { path: ':id/edit', element: <OneTeam edit /> }],
});
const roles = (path: string): RouteObject => ({
  path,
  element: <Allowed needs="people.view"><Roles /></Allowed>,
  children: [{ path: 'create', element: <RoleForm /> }, { path: ':id', element: <OneRole /> }, { path: ':id/edit', element: <OneRole edit /> }],
});

/** The same pages, opened from the sidebar or from the settings. */
export const peopleRoutes = [users('/users'), teams('/teams')];
export const teammateRoutes = [users('users'), teams('teams'), roles('roles'), { path: 'rotations', element: <Allowed needs="people.view"><Rotations /></Allowed> }];
