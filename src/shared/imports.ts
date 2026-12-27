import { z } from 'zod';

export const IMPORT_KINDS = ['users', 'locations', 'vendors', 'parts', 'assets', 'workorders'] as const;
/** In this order, because later lists name what is in earlier ones. */
export type ImportKind = (typeof IMPORT_KINDS)[number];

export interface ImportField {
  key: string;
  label: string;
  required?: boolean;
  /** Other headings that mean the same, in lower case. */
  also: string[];
}
const id: ImportField = { key: 'externalId', label: 'Original ID', also: ['id', 'external id'] };

/** What each list can hold. The headings of the other system were checked against its real exports in December 2026. */
export const IMPORTS: Record<ImportKind, { label: string; fields: ImportField[] }> = {
  users: {
    label: 'Users',
    fields: [
      id,
      { key: 'name', label: 'Full Name', required: true, also: ['name', 'user', 'user name'] },
      { key: 'email', label: 'Email', required: true, also: ['email address', 'e-mail'] },
      { key: 'role', label: 'Role', also: ['user role'] },
      { key: 'teams', label: 'Teams', also: ['team'] },
      { key: 'hourlyRate', label: 'Hourly Rate', also: ['rate'] },
    ],
  },
  locations: {
    label: 'Locations',
    fields: [
      { ...id, also: [...id.also, 'location id'] },
      { key: 'name', label: 'Name', required: true, also: ['location name', 'location'] },
      { key: 'parent', label: 'Parent Location', also: ['parent', 'parent location name'] },
      { key: 'parentId', label: 'Parent ID', also: ['parent location id'] },
      { key: 'address', label: 'Address', also: [] },
      { key: 'description', label: 'Description', also: ['notes'] },
      { key: 'code', label: 'Barcode', also: ['qr/bar code', 'qr code', 'qr/barcode', 'code'] },
    ],
  },
  vendors: {
    label: 'Vendors',
    fields: [
      { ...id, also: [...id.also, 'vendor id'] },
      { key: 'name', label: 'Name', required: true, also: ['vendor name', 'vendor'] },
      { key: 'description', label: 'Description', also: ['notes'] },
      { key: 'contactName', label: 'Contact Name', also: ['contact'] },
      { key: 'contactEmail', label: 'Contact Email', also: ['email'] },
      { key: 'contactPhone', label: 'Contact Phone', also: ['phone', 'phone number'] },
    ],
  },
  parts: {
    label: 'Parts',
    fields: [
      { ...id, also: [...id.also, 'part id'] },
      { key: 'name', label: 'Name', required: true, also: ['part name', 'part'] },
      { key: 'description', label: 'Description', also: [] },
      { key: 'code', label: 'Barcode', also: ['qr/bar code', 'qr code', 'qr/barcode', 'code', 'part number', 'part numbers'] },
      { key: 'unitCost', label: 'Unit Cost', also: ['cost', 'price'] },
      { key: 'location', label: 'Location', also: ['location name'] },
      { key: 'quantity', label: 'Quantity', also: ['quantity in stock', 'units in stock', 'available quantity'] },
      { key: 'minimum', label: 'Minimum Quantity', also: ['minimum', 'minimum in stock', 'min quantity'] },
      { key: 'area', label: 'Area', also: ['bin', 'shelf'] },
      { key: 'types', label: 'Part Types', also: ['types', 'part type', 'type'] },
      { key: 'vendors', label: 'Vendors', also: ['vendor'] },
    ],
  },
  assets: {
    label: 'Assets',
    fields: [
      { ...id, also: [...id.also, 'asset id'] },
      { key: 'name', label: 'Name', required: true, also: ['asset name', 'asset'] },
      { key: 'parent', label: 'Parent Asset', also: ['parent', 'parent asset name'] },
      { key: 'parentId', label: 'Parent ID', also: ['parent asset id'] },
      { key: 'location', label: 'Location', also: ['location name'] },
      { key: 'description', label: 'Description', also: ['notes'] },
      { key: 'manufacturer', label: 'Manufacturer', also: ['make'] },
      { key: 'model', label: 'Model', also: [] },
      { key: 'serialNumber', label: 'Serial Number', also: ['serial', 'serial #'] },
      { key: 'year', label: 'Year', also: [] },
      { key: 'types', label: 'Asset Types', also: ['types', 'asset type', 'type'] },
      { key: 'code', label: 'Barcode', also: ['qr/bar code', 'qr code', 'qr/barcode', 'code'] },
      { key: 'vendors', label: 'Vendors', also: ['vendor'] },
    ],
  },
  workorders: {
    label: 'Work Orders',
    fields: [
      { key: 'number', label: 'Work Order ID', also: ['id', '#', 'number', 'work order number', 'work order #'] },
      { key: 'title', label: 'Title', required: true, also: ['name', 'work order title'] },
      { key: 'description', label: 'Description', also: [] },
      { key: 'status', label: 'Status', also: [] },
      { key: 'priority', label: 'Priority', also: [] },
      { key: 'workType', label: 'Work Type', also: ['type'] },
      { key: 'location', label: 'Location', also: ['location name'] },
      { key: 'asset', label: 'Asset', also: ['asset name'] },
      { key: 'assignees', label: 'Assigned To', also: ['assignees', 'assignee', 'assigned users', 'assigned to users'] },
      { key: 'teams', label: 'Teams', also: ['teams assigned to', 'team', 'assigned teams', 'assigned to teams'] },
      { key: 'categories', label: 'Categories', also: ['category'] },
      { key: 'estimate', label: 'Estimated Time', also: ['estimated duration'] },
      { key: 'startDate', label: 'Start Date', also: ['planned start date'] },
      { key: 'dueDate', label: 'Due Date', also: ['due'] },
      { key: 'createdAt', label: 'Created On', also: ['created at', 'created', 'creation date'] },
      { key: 'createdBy', label: 'Created By', also: ['creator', 'requested by'] },
      { key: 'completedAt', label: 'Completed On', also: ['completed at', 'completion date', 'completed'] },
      { key: 'completedBy', label: 'Completed By', also: [] },
    ],
  },
};

const plain = (s: string) => s.trim().toLowerCase().replace(/[_\s]+/g, ' ').replace(/\s*\*$/, '');

/** Which column holds each field, going by the headings. No column is used twice, and exact labels go first. */
export function matchColumns(kind: ImportKind, headings: string[]): Record<string, number> {
  const names = headings.map(plain);
  const found: Record<string, number> = {};
  const take = (key: string, wanted: string[]) => {
    for (const w of wanted) {
      const at = names.findIndex((n, i) => n === w && !Object.values(found).includes(i));
      if (at >= 0) return void (found[key] = at);
    }
  };
  for (const f of IMPORTS[kind].fields) take(f.key, [plain(f.label)]);
  for (const f of IMPORTS[kind].fields) if (!(f.key in found)) take(f.key, f.also);
  return found;
}

export const MOST_ROWS = 20_000;
/** For both `POST /imports/check`, which changes nothing, and `POST /imports`. The browser reads the file with `parseCsv`. */
export const importInput = z.object({
  kind: z.enum(IMPORT_KINDS),
  /** Without the headings. */
  rows: z.array(z.array(z.string().max(20_000)).max(300)).min(1, 'This file has no rows.').max(MOST_ROWS, 'Import up to 20,000 rows at a time.'),
  /** Field key to column. */
  columns: z.record(z.string(), z.number().int().min(0).max(299)),
  /** How dates such as 04/05/2026 are written. */
  dayFirst: z.boolean().default(false),
});
export interface ImportNote {
  /** As in a spreadsheet, where the headings are line 1. */
  line: number;
  kind: 'problem' | 'warning';
  text: string;
}
export interface ImportResult {
  created: number;
  updated: number;
  unchanged: number;
  /** With any problem nothing is saved. The first 200 notes, problems first. */
  notes: ImportNote[];
  problems: number;
  warnings: number;
}
