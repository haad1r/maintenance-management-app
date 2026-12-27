import { Link, useLocation, useNavigate } from 'react-router';
import type { Quote } from '@shared/contracts/quote';
import type { WorkRequest } from '@shared/contracts/request';
import type { Template } from '@shared/contracts/template';
import { createWorkOrder, type WorkOrder } from '@shared/contracts/workorder';
import { emptyFields, isEmptyField, type TemplateField } from '@shared/template';
import { api, useCan } from '../../api';
import { DateTimeField } from '../../ui/controls';
import { type Prefill, useSaved } from '../../ui/detail/record';
import { RecordForm } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { useKeepList } from '../../ui/listpage/state';
import { customerSource, personItem, type PickItem, refItem, teamItem } from '../../ui/pickers/sources';
import { addEmpty, hasError, WORK_INPUTS, WORK_LABELS, workFields, workInput, workValues } from './fields';
import { durationText } from './duration';
import { plannedRow } from './PlannedParts';
import { moved, RecurrenceField } from './RecurrenceField';
import { kind } from './status';

/** A create form can also open with a day already chosen, from the calendar, or as part of other work. */
type Start = Prefill & { dueDate?: string; subOf?: WorkOrder; request?: WorkRequest; quote?: Quote; corrective?: { of: WorkOrder; title: string; field: { id: string; label: string } | null } };

const present = (items: PickItem[]) => items.filter((i) => !i.gone);

/** What a work order made from a template starts with. What is gone since is left out. */
const fromTemplate = (t: Template) => {
  const v = workValues(t);
  return { title: t.name, ...v, procedure: present(v.procedure), location: present(v.location), asset: present(v.asset), assigned: present(v.assigned), categories: present(v.categories), vendors: present(v.vendors), parts: v.parts.filter((p) => !p.part[0]?.gone).map((p) => ({ ...p, location: present(p.location) })) };
};

/** What the requester filled in, which a template does not replace. */
const fromRequest = ({ title, description, priority, location, asset, pictures, files, customer }: WorkRequest) => ({
  ...(customer ? { customer: [refItem(customer)] } : {}),
  title,
  ...(description ? { description } : {}),
  ...(priority !== 'none' ? { priority } : {}),
  ...(location && !location.deleted ? { location: [refItem(location)] } : {}),
  ...(asset && !asset.deleted ? { asset: [refItem(asset)] } : {}),
  ...(pictures.length ? { pictures } : {}),
  ...(files.length ? { files } : {}),
});

/** What was agreed: the parts, and the hours as an estimate. */
const fromQuote = ({ title, customer, lines }: Quote) => {
  const parts = new Map<string, { part: PickItem; quantity: number }>();
  for (const { part, quantity } of lines) if (part && !part.deleted) parts.set(part.id, { part: refItem(part), quantity: quantity + (parts.get(part.id)?.quantity ?? 0) });
  const hours = lines.reduce((sum, l) => sum + (l.kind === 'labour' ? l.quantity : 0), 0);
  return {
    title,
    customer: customer.deleted ? [] : [refItem(customer)],
    parts: [...parts.values()].map(({ part, quantity }) => ({ ...plannedRow([part]), quantity: String(Math.round(quantity * 1000) / 1000) })),
    ...(hours ? { estimated: durationText(Math.round(hours * 60)) } : {}),
  };
};

/** What a corrective work order starts with. */
const fromFailure = ({ of, title }: NonNullable<Start['corrective']>) => ({
  title,
  location: of.location && !of.location.deleted ? [refItem(of.location)] : [],
  asset: of.asset && !of.asset.deleted ? [refItem(of.asset)] : [],
});

/** What a sub-work order starts with. */
const fromParent = ({ assignees, teams, dueDate, dueTime, startDate, startTime, workType, priority, categories, vendors, customer }: WorkOrder) => ({
  customer: customer && !customer.deleted ? [refItem(customer)] : [],
  assigned: [...assignees.filter((p) => p.active).map(personItem), ...teams.map(teamItem)],
  due: { date: dueDate, time: dueTime },
  start: { date: startDate, time: startTime },
  workType,
  priority,
  categories: categories.filter((c) => !c.deleted).map(refItem),
  vendors: vendors.filter((v) => !v.deleted).map(refItem),
});

const valuesOf = (w?: WorkOrder, start: Start = {}) => ({
  title: w?.title ?? '',
  /** Null until someone chooses: then it is whose asset or location it is. */
  customer: (w ? (w.customer ? [refItem(w.customer)] : []) : start.customer ? [start.customer] : null) as PickItem[] | null,
  ...workValues(w),
  ...(start.location ? { location: [start.location] } : {}),
  ...(start.asset ? { asset: [start.asset] } : {}),
  ...(start.procedure ? { procedure: [start.procedure] } : {}),
  ...(start.categories ? { categories: start.categories } : {}),
  ...(start.vendors ? { vendors: start.vendors } : {}),
  ...(start.parts ? { parts: start.parts.map((p) => plannedRow([p])) } : {}),
  due: { date: w ? w.dueDate : (start.dueDate ?? null), time: w?.dueTime ?? null },
  start: { date: w?.startDate ?? null, time: w?.startTime ?? null },
  recurrence: w?.recurrence ?? null,
  ...(start.template ? fromTemplate(start.template) : {}),
  ...(start.request ? fromRequest(start.request) : {}),
  ...(start.quote ? fromQuote(start.quote) : {}),
  ...(start.corrective ? fromFailure(start.corrective) : {}),
  ...(start.subOf ? fromParent(start.subOf) : {}),
});

/** A hidden field is shown after all if it has to be filled in here, or if the requester wrote in it. */
function hiddenBy(template: Template, request?: WorkRequest): TemplateField[] {
  const given = workInput(fromTemplate(template));
  const asked = request ? fromRequest(request) : {};
  return template.hidden.filter((f) => !(f in asked) && !(template.required.includes(f) && isEmptyField(f, given)));
}

export function WorkOrderForm({ record }: { record?: WorkOrder }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const prefill = (useLocation().state ?? {}) as Start;
  const parent = record ? record.parent : (prefill.subOf ?? null);
  const request = record ? undefined : prefill.request;
  const quote = record ? undefined : prefill.quote;
  const corrective = record ? undefined : prefill.corrective;
  const template = record ? undefined : prefill.template;
  const required = template?.required ?? [];
  const hidden = template ? hiddenBy(template, request) : [];
  const asker = request && (request.createdBy?.name || request.contact);
  const seesParts = useCan('part.view');
  const seesCustomers = useCan('customer.view');
  const name = parent ? 'Sub-Work Order' : 'Work Order';
  const form = useRecordForm({
    start: valuesOf(record, prefill),
    version: record?.version,
    labels: {
      title: 'Title', ...WORK_LABELS, due: 'Due Date', start: 'Start Date', recurrence: 'Recurrence', customer: 'Customer',
    },
    inputs: { ...WORK_INPUTS, customer: ['customerId'] },
    toInput: (v) => ({
      title: v.title,
      ...workInput(v),
      ...(seesParts ? {} : { parts: undefined }),
      customerId: v.customer ? (v.customer[0]?.id ?? null) : undefined,
      dueDate: v.due.date,
      dueTime: v.due.time,
      startDate: v.start.date,
      startTime: v.start.time,
      recurrence: v.recurrence,
      ...(!record && parent ? { parentId: parent.id } : {}),
      ...(template ? { templateId: template.id } : {}),
      ...(request ? { requestId: request.id } : {}),
      ...(quote ? { quoteId: quote.id } : {}),
      ...(corrective ? { correctiveOf: { workOrderId: corrective.of.id, fieldId: corrective.field?.id ?? null } } : {}),
    }),
    schema: createWorkOrder.superRefine((v, ctx) => addEmpty(emptyFields(required, v, 'Required'), ctx)),
    save: (body) => api<WorkOrder>(record ? `/workorders/${record.id}` : '/workorders', { method: record ? 'PATCH' : 'POST', body }),
    latest: async () => {
      const w = await api<WorkOrder>(`/workorders/${record!.id}`);
      return { values: valuesOf(w), version: w.version };
    },
    onSaved: useSaved(kind, !record),
  });
  const { values: v, set, errors: e } = form;
  const theirs = v.asset[0]?.customer ?? v.location[0]?.customer;
  const controls = workFields(form, required);
  // One with a message about it is always shown.
  const part = (f: TemplateField) => (!hidden.includes(f) || hasError(f, e)) && controls[f];
  return (
    <RecordForm form={form} title={`${record ? 'Edit' : 'New'} ${name}`} action={record ? 'Update' : 'Create'} back={!!record} onCancel={() => void navigate(keep(record ? `/workorders/${record.id}` : parent ? `/workorders/${parent.id}` : quote ? `/quotes/${quote.id}` : request ? `/requests/${request.id}` : corrective ? `/workorders/${corrective.of.id}` : '/workorders'))}>
      {parent && <p className="text-muted">Part of #{parent.number} {parent.title}</p>}
      {quote && <p className="text-muted">From quote <Link to={`/quotes/${quote.id}`} className="text-accent hover:underline">#{quote.number}</Link>, which the customer approved.</p>}
      {request && <p className="text-muted">For request <Link to={`/requests/${request.id}`} className="text-accent hover:underline">#{request.number}</Link>{asker && ` from ${asker}`}. Creating this approves it.</p>}
      {template && <p className="text-muted">From the template “{template.name}”.</p>}
      {corrective && <p className="text-muted">Corrective work for #{corrective.of.number} {corrective.of.title}{corrective.field && `: ${corrective.field.label}`}</p>}
      <TitleInput label="Title" placeholder="What needs to be done?" autoFocus={!record} value={v.title} onChange={(x) => set('title', x)} error={e.title} />
      {part('pictures')}
      {part('description')}
      {part('location')}
      {part('asset')}
      {part('procedure') && (
        <div className="flex flex-col gap-1.5">
          {part('procedure')}
          {record?.procedure && v.procedure[0]?.id !== record.procedure.id && <p className="text-muted">Answers already given belong to “{record.procedure.name}” and are no longer shown.</p>}
        </div>
      )}
      {part('assigned')}
      {part('estimatedTime')}
      <DateTimeField label="Due Date" date={v.due.date} time={v.due.time} onChange={(date, time) => {
        set('due', { date, time });
        // Moving one date of saved repeating work leaves its later dates alone.
        const isSaved = record?.recurrence && JSON.stringify(v.recurrence) === JSON.stringify(record.recurrence);
        if (date !== v.due.date && !(isSaved && date)) set('recurrence', (rule) => moved(rule, date));
      }} error={e.dueDate ?? e.dueTime} />
      <DateTimeField label="Start Date" date={v.start.date} time={v.start.time} onChange={(date, time) => set('start', { date, time })} error={e.startDate ?? e.startTime} />
      {parent ? part('workType') : <RecurrenceField value={v.recurrence} dueDate={v.due.date} onChange={(x) => set('recurrence', x)} errors={e}>{part('workType')}</RecurrenceField>}
      {part('priority')}
      {seesParts && part('parts')}
      {part('files')}
      {part('categories')}
      {seesCustomers && <RecordPicker label="Customer" disabled={!!quote} source={customerSource} value={v.customer ?? (theirs ? [theirs] : [])} onChange={(x) => set('customer', x)} error={e.customerId} />}
      {part('vendors')}
    </RecordForm>
  );
}
