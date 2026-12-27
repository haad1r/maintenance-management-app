import { Bookmark, Building2, ChartColumn, Cog, Import, Inbox, type LucideIcon, MapPin, MessagesSquare, Network, RadioTower, ReceiptText, ScanLine, Signature, Store, Tag, Users, Wrench, Zap } from 'lucide-react';
import type { Permission } from '@shared/permissions';
import type { Me } from '../api';

export interface NavItem {
  label: string;
  path: string;
  icon: LucideIcon;
  /** Another address that belongs to the same section. */
  also?: string;
  /** Shown to anyone holding at least one of these. */
  needs: Permission[];
  /** The collection whose unread number is shown beside it. */
  unread?: 'workorders' | 'conversations';
  /** Can be switched off in the settings, and opens for those who approve orders by a rule. */
  feature?: 'purchaseOrders';
  /** Pages that open below it. */
  inside?: { label: string; path: string; needs: Permission[] }[];
}

/** Lists that can be taken out of the app. Requests alone are no reason to open the section. */
const ANY_EXPORT: Permission[] = ['workorder.view', 'asset.view', 'location.view', 'part.view', 'meter.view', 'vendor.view', 'customer.view'];

/** Sections appear here once they work. */
export const NAV: { label: string; items: NavItem[] }[] = [
  {
    label: 'Work',
    items: [
      { label: 'Work Orders', path: '/workorders', icon: Inbox, needs: ['workorder.view'], unread: 'workorders' },
      { label: 'Requests', path: '/requests', icon: Import, needs: ['request.view'] },
      { label: 'Quotes', path: '/quotes', icon: Signature, needs: ['quote.view'] },
      { label: 'Messages', path: '/messages', icon: MessagesSquare, needs: ['message.use'], unread: 'conversations' },
    ],
  },
  {
    label: 'Optimize',
    items: [
      { label: 'Asset Monitoring', path: '/meters', icon: RadioTower, needs: ['meter.view'], inside: [{ label: 'Meters', path: '/meters', needs: ['meter.view'] }] },
      {
        label: 'Reporting', path: '/reporting/workorders', icon: ChartColumn, needs: ANY_EXPORT, inside: [
          { label: 'Work Orders', path: '/reporting/workorders', needs: ['workorder.view'] },
          { label: 'Asset Health', path: '/reporting/asset-health', needs: ['asset.view'] },
          { label: 'Reporting Details', path: '/reporting/details', needs: ['workorder.view'] },
          { label: 'Recent Activity', path: '/reporting/activity', needs: ['workorder.view'] },
          { label: 'Export Data', path: '/reporting/exports', needs: ANY_EXPORT },
          { label: 'Dashboards', path: '/reporting/dashboards', needs: ['workorder.view'] },
        ],
      },
      { label: 'Automations', path: '/automations', icon: Zap, needs: ['automation.view'] },
    ],
  },
  {
    label: 'Manage',
    items: [
      { label: 'Assets', path: '/assets', icon: Network, needs: ['asset.view'] },
      { label: 'Parts Inventory', path: '/parts', icon: Cog, needs: ['part.view'] },
      { label: 'Purchase Orders', path: '/purchaseorders', icon: ReceiptText, needs: ['purchaseorder.view'], feature: 'purchaseOrders' },
      { label: 'Maintenance Plans', path: '/plans', icon: Wrench, needs: ['plan.view'] },
      {
        label: 'Library', path: '/workorderblueprints', icon: Bookmark, needs: ['template.view', 'procedure.view'], inside: [
          { label: 'Work Orders', path: '/workorderblueprints', needs: ['template.view'] },
          { label: 'Procedures', path: '/procedures', needs: ['procedure.view'] },
        ],
      },
      { label: 'Categories', path: '/tags', icon: Tag, needs: ['category.view'] },
      { label: 'Locations', path: '/locations', icon: MapPin, needs: ['location.view'] },
      { label: 'Teams / Users', path: '/users', also: '/teams', icon: Users, needs: ['people.view', 'team.view'] },
      { label: 'Vendors', path: '/vendors', icon: Store, needs: ['vendor.view'] },
      { label: 'Customers', path: '/customers', icon: Building2, needs: ['customer.view'] },
      { label: 'Scan', path: '/scan', icon: ScanLine, needs: ['location.view', 'asset.view', 'part.view'] },
    ],
  },
];

type Who = Pick<Me, 'permissions' | 'organization' | 'approvesOrders'>;
const open = ({ permissions, organization, approvesOrders }: Who) => ({ needs, feature }: Pick<NavItem, 'needs' | 'feature'>) =>
  (!feature || !!organization.purchaseOrdersEnabled) && (needs.some((p) => permissions.includes(p)) || (!!feature && !!approvesOrders));

/** What this person sees. A section that holds others opens the first of them that they may see. */
export const navFor = (me: Who): typeof NAV =>
  NAV.map(({ label, items }) => ({
    label,
    items: items.filter(open(me)).map((i) => {
      const inside = i.inside?.filter(open(me));
      return inside ? { ...i, inside, path: inside[0]!.path } : i;
    }),
  })).filter((g) => g.items.length);

export const homePath = (me: Who) => navFor(me)[0]?.items[0]?.path ?? '/support';
