import { Navigate, Outlet, type RouteObject } from 'react-router';
import { useMe } from '../../api';
import { Allowed } from '../../shell/Allowed';
import { LinkTabs } from '../../ui/LinkTabs';
import { teammateRoutes } from '../people';
import { Customizations } from './Customizations';
import { EmailLog } from './EmailLog';
import { Features } from './Features';
import { General } from './General';
import { Import } from './Import';
import { ApiKeys, Webhooks } from './Integrations';
import { NotificationSettings } from './Notifications';
import { EditPortal, NewPortal } from './PortalEditor';
import { Portals } from './Portals';
import { Profile } from './Profile';

function Settings() {
  const { permissions } = useMe();
  const tabs = [
    ...(permissions.includes('org.manage') ? [{ to: '/settings/general', label: 'General' }, { to: '/settings/features', label: 'Features' }, { to: '/settings/customizations', label: 'Customizations' }] : []),
    ...(permissions.includes('people.manage') || permissions.includes('role.manage') ? [{ to: '/settings/teammates', label: 'Manage Teammates' }] : []),
    ...(permissions.includes('portal.manage') ? [{ to: '/settings/portals', label: 'Request Portals' }] : []),
    ...(permissions.includes('org.manage') ? [{ to: '/settings/integrations', label: 'Integrations' }, { to: '/settings/import', label: 'Import' }] : []),
    ...(permissions.includes('org.manage') ? [{ to: '/settings/emails', label: 'Email Log' }] : []),
    { to: '/settings/notifications', label: 'Notifications' },
    { to: '/settings/profile', label: 'My Profile' },
  ];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-4 pb-1"><LinkTabs label="Settings" tabs={tabs} fill tall /></div>
      <div className="min-h-0 flex-1"><Outlet /></div>
    </div>
  );
}

function Start() {
  const { permissions } = useMe();
  return <Navigate to={permissions.includes('org.manage') ? 'general' : 'profile'} replace />;
}

function Teammates() {
  const { permissions } = useMe();
  return <Allowed needs={permissions.includes('role.manage') ? 'role.manage' : 'people.manage'}><Outlet /></Allowed>;
}

/** They fill the page, without the tabs of the other settings. */
export const portalEditorRoutes: RouteObject[] = [
  { path: '/settings/portals/create', element: <Allowed needs="portal.manage"><NewPortal /></Allowed> },
  { path: '/settings/portals/:id', element: <Allowed needs="portal.manage"><EditPortal /></Allowed> },
];

export const settingsRoutes: RouteObject = {
  path: '/settings',
  element: <Settings />,
  children: [
    { index: true, element: <Start /> },
    { path: 'general', element: <Allowed needs="org.manage"><General /></Allowed> },
    { path: 'features', element: <Allowed needs="org.manage"><Features /></Allowed> },
    { path: 'customizations', element: <Allowed needs="org.manage"><Customizations /></Allowed> },
    { path: 'teammates', element: <Teammates />, children: [{ index: true, element: <Navigate to="users" replace /> }, ...teammateRoutes] },
    { path: 'portals', element: <Allowed needs="portal.manage"><Portals /></Allowed> },
    { path: 'integrations', element: <Allowed needs="org.manage"><Outlet /></Allowed>, children: [{ index: true, element: <Navigate to="keys" replace /> }, { path: 'keys', element: <ApiKeys /> }, { path: 'webhooks', element: <Webhooks /> }] },
    { path: 'import', element: <Allowed needs="org.manage"><Import /></Allowed> },
    { path: 'emails', element: <Allowed needs="org.manage"><EmailLog /></Allowed> },
    { path: 'notifications', element: <NotificationSettings /> },
    { path: 'profile', element: <Profile /> },
  ],
};
