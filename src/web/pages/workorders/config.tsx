import { Bookmark, Boxes, Building2, CalendarClock, CalendarDays, CircleAlert, CircleCheck, Clock, Cog, Columns2, Gauge, Import, Inbox, MapPin, ListChecks, ListTree, Network, RefreshCcw, Share2, Store, Table2, Tag, User, Wrench } from 'lucide-react';
import type { PART_AVAILABILITY } from '@shared/contracts/workorder';
import type { FilterDef, SortDef } from '../../ui/listpage/state';
import type { ViewDef } from '../../ui/listpage/PageHeader';
import { assetSource, categorySource, choices, customerSource, locationSource, partSource, peopleSource, personSource, planSource, procedureSource, savedChoices, templateSource, vendorSource } from '../../ui/pickers/sources';
import { PRIORITY, STATUS, WORK_TYPE } from '../../ui/workorder';
import { RECURRENCE } from './RecurrenceField';

export type TodoTab = 'todo' | 'done';

const labelled = (labels: Record<string, { label: string } | string>) => choices(Object.entries(labels).map(([value, l]) => ({ value, label: typeof l === 'string' ? l : l.label })));

/** Whether the planned parts are there. */
export const AVAILABILITY = { available: 'Available', missing: 'Missing', none: 'No Parts Planned' } satisfies Record<(typeof PART_AVAILABILITY)[number], string>;

export const VIEWS: ViewDef[] = [
  { value: 'todo', label: 'To Do View', icon: Columns2 },
  { value: 'table', label: 'Table View', icon: Table2 },
  { value: 'calendar', label: 'Calendar View', icon: CalendarDays },
  { value: 'workload', label: 'Workload View', icon: Gauge },
];

export const FILTERS: FilterDef[] = [
  { field: 'assignedTo', label: 'Assigned To', icon: User, shown: true, source: peopleSource },
  { field: 'dueDate', label: 'Due Date', icon: Clock, shown: true, kind: 'date' },
  { field: 'location', label: 'Location', icon: MapPin, shown: true, source: locationSource },
  { field: 'priority', label: 'Priority', icon: CircleAlert, shown: true, source: labelled(PRIORITY) },
  { field: 'asset', label: 'Asset', icon: Network, source: assetSource },
  { field: 'assetStatus', label: 'Asset Status', icon: CircleCheck, source: labelled({ online: 'Online', offline: 'Offline', do_not_track: 'Do Not Track' }) },
  { field: 'assetTypes', label: 'Asset Types', icon: Network, source: savedChoices('asset_types') },
  { field: 'category', label: 'Category', icon: Tag, source: categorySource },
  { field: 'completedBy', label: 'Completed By', icon: User, source: personSource },
  { field: 'creator', label: 'Created By', icon: User, source: personSource },
  { field: 'plan', label: 'Maintenance Plan', icon: Wrench, source: planSource },
  { field: 'customer', label: 'Customer', icon: Building2, source: customerSource },
  { field: 'overdue', label: 'Overdue', icon: CircleAlert, kind: 'one', source: labelled({ yes: 'Yes', no: 'No' }) },
  { field: 'fromRequest', label: 'From a Request', icon: Import, kind: 'one', source: labelled({ yes: 'Yes', no: 'No' }) },
  { field: 'level', label: 'Parent / Sub-Work Order', icon: ListTree, kind: 'one', source: labelled({ parent: 'Has sub-work orders', sub: 'Is a sub-work order' }) },
  { field: 'part', label: 'Part', icon: Cog, source: partSource },
  { field: 'partAvailability', label: 'Part Availability', icon: Boxes, source: labelled(AVAILABILITY) },
  { field: 'procedure', label: 'Procedure', icon: ListChecks, source: procedureSource },
  { field: 'template', label: 'Template', icon: Bookmark, source: templateSource },
  { field: 'recurrence', label: 'Recurrence', icon: RefreshCcw, source: labelled(RECURRENCE) },
  { field: 'shared', label: 'Shared Externally', icon: Share2, kind: 'one', source: labelled({ yes: 'Yes', no: 'No' }) },
  { field: 'startDate', label: 'Start Date', icon: CalendarClock, kind: 'date' },
  { field: 'status', label: 'Status', icon: Inbox, source: labelled(STATUS) },
  { field: 'vendor', label: 'Vendor', icon: Store, source: vendorSource },
  { field: 'workType', label: 'Work Type', icon: Wrench, source: labelled(WORK_TYPE) },
];

export const SORTS: SortDef[] = [
  { value: 'priority', label: 'Priority', asc: 'Lowest First', desc: 'Highest First' },
  { value: 'dueDate', label: 'Due Date', asc: 'Earliest First', desc: 'Latest First' },
  { value: 'completedAt', label: 'Completed On', asc: 'Oldest First', desc: 'Most Recent First' },
  { value: 'createdAt', label: 'Created On', asc: 'Oldest First', desc: 'Most Recent First' },
  { value: 'updatedAt', label: 'Last Updated', asc: 'Oldest First', desc: 'Most Recent First' },
  { value: 'number', label: 'ID' },
  { value: 'title', label: 'Title' },
  { value: 'status', label: 'Status' },
];
