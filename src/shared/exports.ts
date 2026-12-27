import type { Permission } from './permissions';

export interface ExportColumn {
  key: string;
  label: string;
  /** Only for those who may see costs. */
  cost?: true;
  /** Only when this much of the procedures was asked for. */
  procedure?: 'summary' | 'answers';
}
export interface ExportDef {
  label: string;
  title: string;
  needs: Permission;
  /** What the dates are about. Without it, there are none to choose. */
  dated?: string;
  columns: ExportColumn[];
}

const cols = (text: Record<string, string>, more: Record<string, Omit<ExportColumn, 'key' | 'label'>> = {}): ExportColumn[] =>
  Object.entries(text).map(([key, label]) => ({ key, label, ...more[key] }));
const cost = { cost: true } as const;
const summary = { procedure: 'summary' } as const;

/** Everything that can be taken out of the app as a list. */
export const EXPORTS = {
  workorders: {
    label: 'Work Orders', title: 'Work Order List', needs: 'workorder.view', dated: 'Work Orders to include in this date range',
    columns: cols({
      number: 'ID', title: 'Title', status: 'Status', priority: 'Priority', workType: 'Work Type', description: 'Description', assignees: 'Assigned To', teams: 'Teams', location: 'Location', asset: 'Asset',
      categories: 'Categories', vendors: 'Vendors', customer: 'Customer', parts: 'Planned Parts', start: 'Start Date', due: 'Due Date', recurrence: 'Recurrence', estimate: 'Estimated Hours', parent: 'Parent Work Order', request: 'Request',
      createdBy: 'Created By', createdAt: 'Created On', completedBy: 'Completed By', completedAt: 'Completed On', hours: 'Hours Logged', labour: 'Labor Cost', used: 'Parts Cost', other: 'Other Cost', total: 'Total Cost',
      procedure: 'Procedure', answered: 'Fields Filled In', score: 'Score (%)', answers: 'Procedure Answers',
    }, { labour: cost, used: cost, other: cost, total: cost, procedure: summary, answered: summary, score: summary, answers: { procedure: 'answers' } }),
  },
  assets: {
    label: 'Assets', title: 'Asset List', needs: 'asset.view',
    columns: cols({
      name: 'Name', status: 'Status', downtimeType: 'Downtime Type', reason: 'Downtime Reason', criticality: 'Criticality', types: 'Asset Types', location: 'Location', parent: 'Parent Asset', description: 'Description',
      manufacturer: 'Manufacturer', model: 'Model', serialNumber: 'Serial Number', year: 'Year', code: 'QR Code/Barcode', teams: 'Teams in Charge', vendors: 'Vendors', customer: 'Customer', parts: 'Parts', createdBy: 'Created By', createdAt: 'Created On',
    }),
  },
  asset_status: {
    label: 'Asset Status', title: 'Asset Status History', needs: 'asset.view', dated: 'Status changes in this date range',
    columns: cols({ asset: 'Asset', status: 'Status', downtimeType: 'Downtime Type', reason: 'Downtime Reason', from: 'From', until: 'Until', hours: 'Hours', note: 'Notes', by: 'Changed By' }),
  },
  locations: {
    label: 'Locations', title: 'Location List', needs: 'location.view',
    columns: cols({ name: 'Name', within: 'Parent Location', address: 'Address', description: 'Description', code: 'QR Code/Barcode', teams: 'Teams in Charge', vendors: 'Vendors', customer: 'Customer', createdBy: 'Created By', createdAt: 'Created On' }),
  },
  parts: {
    label: 'Parts', title: 'Part List', needs: 'part.view',
    columns: cols({
      name: 'Name', description: 'Description', types: 'Part Types', code: 'QR Code/Barcode', quantity: 'Available Quantity', minimum: 'Minimum Quantity', restock: 'Needs Restock', stock: 'Locations', unitCost: 'Unit Cost', worth: 'Stock Value',
      leadTime: 'Lead Time (days)', assets: 'Assets', teams: 'Teams in Charge', vendors: 'Vendors', createdBy: 'Created By', createdAt: 'Created On',
    }, { unitCost: cost, worth: cost }),
  },
  part_moves: {
    label: 'Part Transactions', title: 'Part Transactions', needs: 'part.view', dated: 'Transactions in this date range',
    columns: cols({ at: 'Date', part: 'Part', location: 'Location', kind: 'Transaction', change: 'Change', after: 'Quantity Afterwards', order: 'Work Order', purchase: 'Purchase Order', note: 'Notes', by: 'By' }),
  },
  meters: {
    label: 'Meters', title: 'Meter List', needs: 'meter.view',
    columns: cols({ name: 'Name', description: 'Description', unit: 'Unit', asset: 'Asset', location: 'Location', last: 'Last Reading', lastAt: 'Last Reading On', frequency: 'Reading Frequency', nextDue: 'Next Reading Due', createdBy: 'Created By', createdAt: 'Created On' }),
  },
  meter_readings: {
    label: 'Meter Reading', title: 'Meter Readings', needs: 'meter.view', dated: 'Readings in this date range',
    columns: cols({ at: 'Date', meter: 'Meter', value: 'Reading', unit: 'Unit', asset: 'Asset', location: 'Location', order: 'Work Order', note: 'Notes', by: 'Read By' }),
  },
  vendors: {
    label: 'Vendors', title: 'Vendor List', needs: 'vendor.view',
    columns: cols({ name: 'Name', types: 'Vendor Types', description: 'Description', contacts: 'Contacts', locations: 'Locations', assets: 'Assets', parts: 'Parts', createdBy: 'Created By', createdAt: 'Created On' }),
  },
  customers: {
    label: 'Customers', title: 'Customer List', needs: 'customer.view',
    columns: cols({ name: 'Name', contacts: 'Contacts', locations: 'Locations', assets: 'Assets', notes: 'Notes', createdBy: 'Created By', createdAt: 'Created On' }),
  },
  requests: {
    label: 'Requests', title: 'Request List', needs: 'request.view', dated: 'Requests created in this date range',
    columns: cols({
      number: 'ID', title: 'Title', status: 'Status', priority: 'Priority', description: 'Description', location: 'Location', asset: 'Asset', createdBy: 'Requested By', contact: 'Contact', portal: 'Portal', createdAt: 'Created On',
      decidedBy: 'Decided By', decidedAt: 'Decided On', reason: 'Reason for Declining', order: 'Work Order', orderStatus: 'Work Order Status',
    }),
  },
  time_costs: {
    label: 'Time & Cost Tracking', title: 'Time & Cost Tracking', needs: 'workorder.view', dated: 'Time and costs in this date range',
    columns: cols({
      day: 'Date', number: 'Work Order ID', title: 'Work Order', location: 'Location', asset: 'Asset', kind: 'Type', item: 'Item', person: 'Person', hours: 'Hours', rate: 'Hourly Rate', quantity: 'Quantity', unitCost: 'Unit Cost', amount: 'Cost', vendor: 'Vendor', note: 'Notes',
    }, { rate: cost, unitCost: cost, amount: cost }),
  },
  labour: {
    label: 'Labor Utilization', title: 'Labor Utilization', needs: 'workorder.view', dated: 'Time in this date range',
    columns: cols({ person: 'Person', teams: 'Teams', orders: 'Work Orders', work: 'Work Hours', travel: 'Travel Hours', other: 'Other Hours', hours: 'Total Hours', share: 'Share of All Hours (%)', amount: 'Labor Cost' }, { amount: cost }),
  },
} as const satisfies Record<string, ExportDef>;

export type ExportKind = keyof typeof EXPORTS;
export const EXPORT_KINDS = Object.keys(EXPORTS) as [ExportKind, ...ExportKind[]];
export const exportDef = (kind: ExportKind): ExportDef => EXPORTS[kind];

export const PROCEDURE_FORMATS = { none: 'Leave out', summary: 'Summary', answers: 'All answers' } as const;
export type ProcedureFormat = keyof typeof PROCEDURE_FORMATS;
export const INCLUDES = { created: 'Planned or Created', due: 'Due', completed: 'Completed' } as const;
export type Include = keyof typeof INCLUDES;
/** No single export gets longer than this. */
export const MOST_ROWS = 20_000;

/** The columns there are to choose from. */
export const columnsFor = (kind: ExportKind, procedure: ProcedureFormat, seesCosts: boolean): ExportColumn[] =>
  exportDef(kind).columns.filter((c) => (seesCosts || !c.cost) && (!c.procedure || procedure === 'answers' || procedure === c.procedure));
