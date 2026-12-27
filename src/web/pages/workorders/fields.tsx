import type { ReactNode, SetStateAction } from 'react';
import type { FileRef } from '@shared/contracts/common';
import { PRIORITIES, type Priority, WORK_TYPES, type WorkOrder, type WorkType } from '@shared/contracts/workorder';
import type { TemplateField } from '@shared/template';
import { Input, RadioGroup, Select, TextArea } from '../../ui/controls';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { assetSource, categorySource, idsOf, locationSource, peopleSource, personItem, type PickItem, procedureSource, refItem, teamItem, vendorSource } from '../../ui/pickers/sources';
import { PRIORITY, WORK_TYPE } from '../../ui/workorder';
import { durationText, parseDuration } from './duration';
import { PlannedFields, plannedInput, type PlannedRow, plannedRows } from './PlannedParts';

/** What work orders and their templates have in common, as a form holds it. */
export interface WorkValues {
  pictures: FileRef[];
  description: string;
  estimated: string;
  procedure: PickItem[];
  location: PickItem[];
  asset: PickItem[];
  assigned: PickItem[];
  workType: WorkType;
  priority: Priority;
  files: FileRef[];
  categories: PickItem[];
  vendors: PickItem[];
  parts: PlannedRow[];
}

export const FIELD_NAMES: Record<TemplateField, string> = {
  pictures: 'Pictures', description: 'Description', estimatedTime: 'Estimated Time', procedure: 'Procedure', location: 'Location', asset: 'Asset', assigned: 'Assigned To', workType: 'Work Type', priority: 'Priority', files: 'Files', categories: 'Categories', vendors: 'Vendors', parts: 'Parts',
};
const { estimatedTime, ...sameNames } = FIELD_NAMES;
export const WORK_LABELS = { ...sameNames, estimated: estimatedTime };

/** What each is called in what is sent, where that differs. */
export const WORK_INPUTS: { [K in keyof WorkValues]?: string[] } = { estimated: ['estimatedMinutes'], procedure: ['procedureId'], location: ['locationId'], asset: ['assetId'], assigned: ['assigneeIds', 'teamIds'], categories: ['categoryIds'], vendors: ['vendorIds'] };
export const hasError = (field: TemplateField, errors: Record<string, string>) => {
  const key = field === 'estimatedTime' ? 'estimated' : field;
  return (WORK_INPUTS[key] ?? [key]).some((k) => Object.keys(errors).some((e) => e === k || e.startsWith(`${k}.`)));
};

const oneOf = (r: WorkOrder['location']) => (r ? [refItem(r)] : []);
export const workValues = (w?: Pick<WorkOrder, 'pictures' | 'description' | 'estimatedMinutes' | 'location' | 'assignees' | 'teams' | 'workType' | 'priority' | 'files' | 'categories' | 'vendors' | 'parts'> & { procedure: WorkOrder['location']; asset: WorkOrder['location'] }): WorkValues => ({
  pictures: w?.pictures ?? [],
  description: w?.description ?? '',
  estimated: durationText(w?.estimatedMinutes ?? null),
  procedure: oneOf(w?.procedure ?? null),
  location: oneOf(w?.location ?? null),
  asset: oneOf(w?.asset ?? null),
  assigned: w ? [...w.assignees.map(personItem), ...w.teams.map(teamItem)] : [],
  workType: w?.workType ?? 'reactive',
  priority: w?.priority ?? 'none',
  files: w?.files ?? [],
  categories: w?.categories.map(refItem) ?? [],
  vendors: w?.vendors.map(refItem) ?? [],
  parts: plannedRows(w?.parts ?? []),
});

export const workInput = (v: WorkValues) => ({
  description: v.description,
  workType: v.workType,
  priority: v.priority,
  locationId: v.location[0]?.id ?? null,
  assetId: v.asset[0]?.id ?? null,
  procedureId: v.procedure[0]?.id ?? null,
  assigneeIds: idsOf(v.assigned.filter((a) => a.kind !== 'team')),
  teamIds: idsOf(v.assigned.filter((a) => a.kind === 'team')),
  estimatedMinutes: parseDuration(v.estimated),
  categoryIds: idsOf(v.categories),
  vendorIds: idsOf(v.vendors),
  parts: plannedInput(v.parts),
  pictures: idsOf(v.pictures),
  files: idsOf(v.files),
});

/** Any form that holds at least these values. */
interface Form {
  values: WorkValues;
  set(field: never, value: never): void;
  errors: Record<string, string>;
}
/** Each of their controls. `required` ones say so. */
export function workFields({ values: v, errors: e, ...form }: Form, required: readonly TemplateField[] = []): Record<TemplateField, ReactNode> {
  const set = form.set as <K extends keyof WorkValues>(field: K, value: SetStateAction<WorkValues[K]>) => void;
  const must = (f: TemplateField) => required.includes(f);
  return {
    pictures: <FilePicker label="Pictures" kind="pictures" mustAdd={must('pictures')} value={v.pictures} onChange={(x) => set('pictures', x)} error={e.pictures} />,
    description: <TextArea label="Description" placeholder="Add a description" required={must('description')} value={v.description} onChange={(x) => set('description', x)} error={e.description} />,
    estimatedTime: <Input label="Estimated Time" placeholder="For example, 1h 30m" value={v.estimated} onChange={(x) => set('estimated', x)} error={e.estimatedMinutes} />,
    procedure: <RecordPicker label="Procedure" source={procedureSource} mustChoose={must('procedure')} value={v.procedure} onChange={(x) => set('procedure', x)} error={e.procedureId} />,
    location: <RecordPicker label="Location" source={locationSource} mustChoose={must('location')} value={v.location} onChange={(x) => set('location', x)} error={e.locationId} />,
    asset: <RecordPicker label="Asset" source={assetSource} mustChoose={must('asset')} value={v.asset} onChange={(x) => set('asset', x)} error={e.assetId} />,
    assigned: <RecordPicker label="Assigned To" source={peopleSource} multiple mustChoose={must('assigned')} value={v.assigned} onChange={(x) => set('assigned', x)} error={e.assigneeIds ?? e.teamIds} />,
    workType: <Select label="Work Type" value={v.workType} onChange={(x) => set('workType', x)} options={WORK_TYPES.map((t) => ({ value: t, label: WORK_TYPE[t] }))} />,
    priority: (
      <div className="flex flex-col gap-1.5">
        <span className="font-semibold">Priority{must('priority') && <span className="font-normal text-muted"> (Required)</span>}</span>
        <RadioGroup label="Priority" value={v.priority} onChange={(x) => set('priority', x)} options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY[p].label }))} error={e.priority} />
      </div>
    ),
    files: <FilePicker label="Files" kind="files" mustAdd={must('files')} value={v.files} onChange={(x) => set('files', x)} error={e.files} />,
    categories: <RecordPicker label="Categories" source={categorySource} multiple mustChoose={must('categories')} value={v.categories} onChange={(x) => set('categories', x)} error={e.categoryIds} />,
    vendors: <RecordPicker label="Vendors" source={vendorSource} multiple mustChoose={must('vendors')} value={v.vendors} onChange={(x) => set('vendors', x)} error={e.vendorIds} />,
    parts: <PlannedFields mustAdd={must('parts')} rows={v.parts} onChange={(x) => set('parts', x)} errors={e} />,
  };
}

/** Adds messages by input name to a check of the whole form. */
export const addEmpty = (found: Record<string, string>, ctx: { addIssue(issue: { code: 'custom'; message: string; path: string[] }): void }) => {
  for (const [path, message] of Object.entries(found)) ctx.addIssue({ code: 'custom', message, path: [path] });
};
