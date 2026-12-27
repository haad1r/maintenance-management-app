import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronUp, Eye, EyeOff, Lock } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { createTemplate, type Template } from '@shared/contracts/template';
import { CAN_REQUIRE, emptyFields, type TemplateField } from '@shared/template';
import { api, useCan } from '../../api';
import { Allowed } from '../../shell/Allowed';
import { Button, Checkbox, IconButton } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { useMay, useSaved } from '../../ui/detail/record';
import { EmptyState, ErrorState, Skeleton, Tabs } from '../../ui/display';
import { DiscardDialog, SaveNotices } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { UploadContext } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, teamItem, teamSource } from '../../ui/pickers/sources';
import { addEmpty, FIELD_NAMES, WORK_INPUTS, WORK_LABELS, workFields, workInput, workValues } from '../workorders/fields';
import { kind } from './TemplateDetail';

const valuesOf = (t?: Template) => ({
  name: t?.name ?? '',
  ...workValues(t),
  relevantTeams: t?.relevantTeams.map(teamItem) ?? [],
  hidden: t?.hidden ?? ([] as TemplateField[]),
  required: t?.required ?? ([] as TemplateField[]),
});

const WORK = ['procedure', 'assigned', 'location', 'asset', 'workType', 'priority', 'categories', 'vendors'] as const;

/** Nobody could fill in what they cannot see. */
const schema = createTemplate.superRefine((v, ctx) => addEmpty(emptyFields((v.required ?? []).filter((f) => v.hidden?.includes(f)), v, 'This is required, so fill it in here or show it.'), ctx));

function Card({ title, open, onToggle, children }: { title: string; open: boolean; onToggle(): void; children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded border border-line bg-white">
      <button type="button" aria-expanded={open} onClick={onToggle} className={cx('flex h-[58px] w-full items-center justify-between px-5 text-lg font-medium', open && 'border-b border-line')}>
        {title}{open ? <ChevronUp size={18} className="text-muted" aria-hidden /> : <ChevronDown size={18} className="text-muted" aria-hidden />}
      </button>
      {open && <div className="flex flex-col gap-7 p-5">{children}</div>}
    </section>
  );
}

function Editor({ template }: { template?: Template }) {
  const navigate = useNavigate();
  const body = useRef<HTMLFormElement>(null);
  const [tab, setTab] = useState<'template' | 'settings'>('template');
  const [folded, setFolded] = useState<string[]>([]);
  const seesParts = useCan('part.view');
  const form = useRecordForm({
    start: valuesOf(template),
    version: template?.version,
    labels: { name: 'Title', ...WORK_LABELS, relevantTeams: 'Relevant Teams', hidden: 'Hidden Fields', required: 'Required Fields' },
    inputs: { ...WORK_INPUTS, relevantTeams: ['relevantTeamIds'] },
    toInput: (v) => ({ name: v.name, ...workInput(v), ...(seesParts ? {} : { parts: undefined }), relevantTeamIds: idsOf(v.relevantTeams), hidden: v.hidden, required: v.required }),
    schema,
    save: (input) => api<Template>(template ? `/templates/${template.id}` : '/templates', { method: template ? 'PATCH' : 'POST', body: input }),
    latest: async () => {
      const t = await api<Template>(`/templates/${template!.id}`);
      return { values: valuesOf(t), version: t.version };
    },
    onSaved: useSaved(kind, !template),
  });
  const { values: v, set, errors: e } = form;

  // Shows what needs attention, wherever it is.
  useEffect(() => {
    const paths = Object.keys(e);
    if (!form.failures || !paths.length) return;
    setTab(paths.every((p) => p === 'relevantTeamIds') ? 'settings' : 'template');
    setFolded([]);
    const timer = setTimeout(() => body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    return () => clearTimeout(timer);
  }, [form.failures]);

  const controls = workFields(form);
  const flip = (list: 'hidden' | 'required', field: TemplateField) => set(list, (now) => (now.includes(field) ? now.filter((f) => f !== field) : [...now, field]));
  const row = (field: TemplateField) => {
    const isHidden = v.hidden.includes(field);
    const name = FIELD_NAMES[field];
    return (
      <div key={field} role="group" aria-label={name} className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <div className={cx('min-w-0 flex-1', isHidden && 'opacity-60')}>{controls[field]}</div>
          <IconButton label={`${isHidden ? 'Show' : 'Hide'} ${name}`} className={cx('mt-6', isHidden ? 'text-faint' : 'text-accent')} onClick={() => flip('hidden', field)}>{isHidden ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}</IconButton>
        </div>
        {isHidden && <p className="text-[13px] text-muted">Left out of the form. Work orders still get what is entered here.</p>}
        {CAN_REQUIRE.includes(field) && <Checkbox label="Required Field" checked={v.required.includes(field)} onChange={() => flip('required', field)} />}
      </div>
    );
  };
  const card = (title: string, children: ReactNode) => <Card title={title} open={!folded.includes(title)} onToggle={() => setFolded((now) => (now.includes(title) ? now.filter((f) => f !== title) : [...now, title]))}>{children}</Card>;

  const title = template ? 'Edit Work Order Template' : 'New Work Order Template';
  const goesOn = !template && tab === 'template';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-[61px] shrink-0 items-center gap-3 border-b border-line px-4 max-md:h-auto max-md:flex-wrap max-md:gap-2 max-md:px-2 max-md:pt-2">
        <IconButton label="Back" onClick={() => void navigate(template ? `${kind.path}/${template.id}` : kind.path)}><ChevronLeft size={20} aria-hidden /></IconButton>
        <h1 className="w-60 truncate font-medium max-md:w-auto max-md:min-w-0 max-md:flex-1">{title}</h1>
        <div className="mx-auto w-[500px] self-end max-md:order-last max-md:mx-0 max-md:w-full"><Tabs<typeof tab> fill label="Editor" value={tab} onChange={setTab} tabs={[{ value: 'template', label: 'Work Order Template' }, { value: 'settings', label: 'Settings' }]} /></div>
        <div className="flex w-60 items-center justify-end gap-3 max-md:w-auto">
          {form.uploading && <span role="status" className="text-muted">Uploading…</span>}
          {goesOn ? <Button onClick={() => setTab('settings')}>Continue</Button> : <Button disabled={form.uploading} pending={form.pending} onClick={() => void form.submit()}>{template ? 'Update' : 'Create'}</Button>}
        </div>
      </header>
      <UploadContext value={form.trackUpload}>
        <form ref={body} aria-label={title} noValidate onSubmit={(x) => x.preventDefault()} className="relative min-h-0 flex-1 overflow-y-auto bg-canvas py-8 max-md:py-4">
          <div className="mx-auto flex w-[832px] max-w-full flex-col gap-8 px-4 max-md:gap-5 max-md:px-3">
            <SaveNotices form={form} />
            {/* Both stay in place, so that files go on uploading. */}
            <div hidden={tab !== 'template'} className={cx('flex-col gap-8', tab === 'template' && 'flex')}>
              {card('Summary', (
                <>
                  <TitleInput label="Title" placeholder="Work Order Template Title" autoFocus={!template} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
                  {(['pictures', 'files', 'description', 'estimatedTime'] as const).map(row)}
                </>
              ))}
              {card('Work Information', ([...WORK, ...(seesParts ? ['parts' as const] : [])]).map(row))}
            </div>
            {tab === 'settings' && (
              <div className="flex flex-col gap-3 rounded border border-line bg-white p-5">
                <RecordPicker label="Relevant Teams" source={teamSource} multiple value={v.relevantTeams} onChange={(x) => set('relevantTeams', x)} error={e.relevantTeamIds} />
                <p className="text-muted">Helps these teams find the template. Everyone who may see templates can still use it.</p>
              </div>
            )}
          </div>
        </form>
      </UploadContext>
      <DiscardDialog form={form} />
    </div>
  );
}

export const NewTemplate = () => <Allowed needs="template.create"><Editor /></Allowed>;

export function EditTemplate() {
  const id = useParams().id!;
  const may = useMay();
  // Loaded once: what others save meanwhile must not replace what is being typed.
  const { data, error, refetch } = useQuery({ queryKey: ['template-editor', id], queryFn: () => api<Template>(`/templates/${id}`), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  if (!data) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />;
  if (!may('template', 'edit', data)) return <EmptyState icon={Lock} title="You do not have access to this page." />;
  return <Editor key={id} template={data} />;
}
