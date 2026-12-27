import { QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { createQueryClient, useMe } from './api';
import { AcceptInvite, ForgotPassword, SetPassword, SignIn } from './pages/auth/AuthPages';
import { assetRoutes } from './pages/assets';
import { categoryRoutes } from './pages/categories';
import { customerRoutes } from './pages/customers';
import { locationRoutes } from './pages/locations';
import { messageRoutes } from './pages/messages';
import { automationRoutes } from './pages/automations';
import { meterRoutes } from './pages/meters';
import { partRoutes } from './pages/parts';
import { peopleRoutes } from './pages/people';
import { PublicRequest } from './pages/portal/PublicRequest';
import { planRoutes } from './pages/plans';
import { procedureRoutes } from './pages/procedures';
import { purchaseOrderRoutes } from './pages/purchaseorders';
import { PrintOrder } from './pages/purchaseorders/PrintOrder';
import { quoteRoutes } from './pages/quotes';
import { PrintQuote } from './pages/quotes/PrintQuote';
import { exportPrintRoute, reportingRoutes } from './pages/reporting';
import { requestRoutes } from './pages/requests';
import { portalEditorRoutes, settingsRoutes } from './pages/settings';
import { SharedQuote } from './pages/share/SharedQuote';
import { SharedWorkOrder } from './pages/share/SharedWorkOrder';
import { Scan } from './pages/scan';
import { Support } from './pages/Support';
import { templateRoutes } from './pages/templates';
import { vendorRoutes } from './pages/vendors';
import { workOrderRoutes } from './pages/workorders';
import { homePath } from './shell/nav';
import { More } from './shell/Phone';
import { Shell } from './shell/Shell';
import { EmptyState } from './ui/display';
import { CircleHelp } from 'lucide-react';
import { ToastProvider } from './ui/toast';

const Home = () => <Navigate to={homePath(useMe())} replace />;
const NotFound = () => <EmptyState icon={CircleHelp} title="This page does not exist." />;

export const routes: RouteObject[] = [
  { path: '/signin', element: <SignIn /> },
  { path: '/forgot-password', element: <ForgotPassword /> },
  { path: '/set-password', element: <SetPassword /> },
  { path: '/invite/:token', element: <AcceptInvite /> },
  { path: '/portal/:token', element: <PublicRequest /> },
  { path: '/shared/:token', element: <SharedWorkOrder /> },
  { path: '/quote/:token', element: <SharedQuote /> },
  { element: <Shell bare />, children: [{ path: '/purchaseorders/:id/print', element: <PrintOrder /> }, { path: '/quotes/:id/print', element: <PrintQuote /> }, exportPrintRoute] },
  {
    element: <Shell />,
    children: [
      { index: true, element: <Home /> },
      assetRoutes,
      partRoutes,
      meterRoutes,
      ...automationRoutes,
      ...reportingRoutes,
      purchaseOrderRoutes,
      planRoutes,
      categoryRoutes,
      locationRoutes,
      vendorRoutes,
      customerRoutes,
      workOrderRoutes,
      requestRoutes,
      quoteRoutes,
      messageRoutes,
      ...templateRoutes,
      ...procedureRoutes,
      ...peopleRoutes,
      settingsRoutes,
      ...portalEditorRoutes,
      { path: '/support', element: <Support /> },
      { path: '/more', element: <More /> },
      { path: '/scan', element: <Scan /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];

const client = createQueryClient();
export function App() {
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={createdRouter()} />
      </ToastProvider>
    </QueryClientProvider>
  );
}

let router: ReturnType<typeof createBrowserRouter> | undefined;
const createdRouter = () => (router ??= createBrowserRouter(routes));
