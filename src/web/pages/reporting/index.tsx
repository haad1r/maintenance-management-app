import type { ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import { Allowed, NoAccess } from '../../shell/Allowed';
import { Activity } from './Activity';
import { Builder } from './Builder';
import { Dashboard, Dashboards } from './Dashboards';
import { Details } from './Details';
import { ExportPrint } from './ExportPrint';
import { Exports } from './Exports';
import { useKinds } from './exportState';
import { Health } from './Health';
import { WorkOrderReports } from './WorkOrderReports';

const WithExports = ({ children }: { children: ReactNode }) => (useKinds().length ? children : <NoAccess />);

export const reportingRoutes: RouteObject[] = [
  { path: '/reporting/workorders', element: <Allowed needs="workorder.view"><WorkOrderReports /></Allowed> },
  { path: '/reporting/details', element: <Allowed needs="workorder.view"><Details /></Allowed> },
  { path: '/reporting/asset-health', element: <Allowed needs="asset.view"><Health /></Allowed> },
  { path: '/reporting/activity', element: <Allowed needs="workorder.view"><Activity /></Allowed> },
  { path: '/reporting/exports', element: <WithExports><Exports /></WithExports> },
  { path: '/reporting/build', element: <Allowed needs="workorder.view"><Builder /></Allowed> },
  { path: '/reporting/dashboards', element: <Allowed needs="workorder.view"><Dashboards /></Allowed> },
  { path: '/reporting/dashboards/:id', element: <Allowed needs="workorder.view"><Dashboard /></Allowed> },
];
export const exportPrintRoute: RouteObject = { path: '/reporting/exports/print', element: <WithExports><ExportPrint /></WithExports> };
