import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, Lock } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { Condition } from '@shared/automation';
import { type Automation, createAutomation } from '@shared/contracts/automation';
import { api } from '../../api';
import { Allowed } from '../../shell/Allowed';
import { Button, IconButton, TextArea } from '../../ui/controls';
import { useMay, useSaved } from '../../ui/detail/record';
import { EmptyState, ErrorState, Skeleton } from '../../ui/display';
import { numberIn } from '../../ui/form/numbers';
import { DiscardDialog, SaveNotices } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { useKeepList } from '../../ui/listpage/state';
import { actionInput, actionText, Actions, type ActionText } from './Actions';
import { automationKind } from './common';
import { Conditions } from './Conditions';
import { type Keyed, keyed } from './Step';
import { newTrigger, triggerInput, Triggers, triggerText } from './Triggers';

const valuesOf = (a?: Automation) => ({
  name: a?.name ?? '',
  description: a?.description ?? '',
  triggers: a ? a.triggers.map((t) => triggerText(t, a.meters)) : [newTrigger()],
  conditions: (a?.conditions ?? []).map((c) => keyed(c)) as Keyed<Condition>[],
  actions: a ? a.actions.map((x) => actionText(x, a)) : ([] as Keyed<ActionText>[]),
  wait: a?.throttleHours?.toString() ?? '',
});

function Editor({ record }: { record?: Automation }) {
  const navigate = useNavigate();
  const keep = useKeepList();
  const body = useRef<HTMLFormElement>(null);
  const form = useRecordForm({
    start: valuesOf(record),
    version: record?.version,
    labels: { name: 'Name', description: 'Description', triggers: 'Trigger', conditions: 'Conditions', actions: 'Actions', wait: 'Wait Before Running Again' },
    inputs: { wait: ['throttleHours'] },
    toInput: ({ name, description, triggers, conditions, actions, wait }) => ({
      name,
      description,
      triggers: triggers.map(triggerInput),
      conditions: conditions.map(({ key: _, ...c }) => c),
      actions: actions.map(actionInput),
      throttleHours: wait.trim() ? numberIn(wait) : null,
    }),
    schema: createAutomation,
    save: (input) => api<Automation>(record ? `/automations/${record.id}` : '/automations', { method: record ? 'PATCH' : 'POST', body: input }),
    latest: async () => {
      const a = await api<Automation>(`/automations/${record!.id}`);
      return { values: valuesOf(a), version: a.version };
    },
    onSaved: useSaved(automationKind, !record),
  });
  const { values: v, set, errors: e } = form;
  useEffect(() => {
    if (form.failures) body.current?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')?.focus();
  }, [form.failures]);
  const title = record ? 'Edit Automation' : 'New Automation';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-[61px] shrink-0 items-center gap-3 border-b border-line px-4">
        <IconButton label="Back" onClick={() => void navigate(keep(record ? `/automations/${record.id}` : '/automations'))}><ChevronLeft size={20} aria-hidden /></IconButton>
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h1>
        <Button pending={form.pending} onClick={() => void form.submit()}>{record ? 'Update' : 'Create'}</Button>
      </header>
      <form ref={body} aria-label={title} noValidate onSubmit={(x) => x.preventDefault()} className="relative min-h-0 flex-1 overflow-y-auto bg-canvas py-8 max-md:py-4">
        <div className="mx-auto flex w-[760px] max-w-full flex-col gap-8 px-4 max-md:gap-5 max-md:px-3">
          <SaveNotices form={form} />
          <div className="flex flex-col gap-5 rounded border border-line bg-white p-5">
            <TitleInput label="Name" placeholder="Enter Automation Name" autoFocus={!record} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
            <TextArea label="Description" placeholder="What will this automation do?" rows={2} value={v.description} onChange={(x) => set('description', x)} error={e.description} />
          </div>
          <div className="pl-2">
            <Triggers value={v.triggers} onChange={(x) => set('triggers', x)} errors={e} />
            <Conditions value={v.conditions} onChange={(x) => set('conditions', x)} wait={v.wait} onWait={(x) => set('wait', x)} errors={e} />
            <Actions value={v.actions} onChange={(x) => set('actions', x)} errors={e} />
          </div>
        </div>
      </form>
      <DiscardDialog form={form} />
    </div>
  );
}

export const NewAutomation = () => <Allowed needs="automation.create"><Editor /></Allowed>;

export function EditAutomation() {
  const id = useParams().id!;
  const may = useMay();
  // Loaded once: what others save meanwhile must not replace what is being typed.
  const { data, error, refetch } = useQuery({ queryKey: ['automation-editor', id], queryFn: () => api<Automation>(`/automations/${id}`), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  if (!data) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />;
  if (!may('automation', 'edit', data)) return <EmptyState icon={Lock} title="You do not have access to this page." />;
  return <Editor key={id} record={data} />;
}
