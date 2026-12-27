import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Heading, ListTree, Lock, Plus, Rows3 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { createProcedure, type Named, type Procedure } from '@shared/contracts/procedure';
import { type Answers, checkItems, isField, type Item, MAX_ITEMS } from '@shared/procedure';
import { api, refresh } from '../../api';
import { Allowed } from '../../shell/Allowed';
import { Button, Checkbox, IconButton, Input, TextArea, Toggle } from '../../ui/controls';
import { useMay } from '../../ui/detail/record';
import { EmptyState, ErrorState, Skeleton, Tabs } from '../../ui/display';
import { DiscardDialog, SaveNotices } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { Dialog } from '../../ui/overlays';
import { UploadContext } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { assetSource, categorySource, idsOf, locationSource, personItem, refItem, teamSource } from '../../ui/pickers/sources';
import { ProcedureView } from '../../ui/procedure/ProcedureView';
import { useToast } from '../../ui/toast';
import { newField, newId, newNested, newTitle, settle, withScores } from './editing';
import { ItemCard, type Known } from './ItemEditor';

const valuesOf = (p?: Procedure) => ({
  name: p?.name ?? '',
  description: p?.description ?? '',
  items: p?.items ?? ([] as Item[]),
  scoring: p?.scoring ?? false,
  goal: p?.goal?.toString() ?? '',
  categories: p?.categories.map(refItem) ?? [],
  teams: p?.inCharge.map(refItem) ?? [],
  locations: p?.locations.map(refItem) ?? [],
  assets: p?.assets.map(refItem) ?? [],
});

function learn(known: Known, p: Named & { items: Item[] }) {
  for (const f of p.files) known.files.set(f.id, f);
  for (const x of p.people) known.picks.set(x.id, personItem(x));
  for (const t of p.teams) known.picks.set(t.id, { ...refItem(t), kind: 'team' });
  for (const m of p.meters ?? []) known.picks.set(m.id, { ...refItem(m), detail: m.unit });
  for (const i of p.items) if (i.type === 'procedure' && i.procedureId) known.picks.set(i.procedureId, { id: i.procedureId, name: i.label });
  return known;
}

/** Publishing asks for more than keeping a draft does. */
const schema = createProcedure.superRefine((v, ctx) => {
  if (!v.publish) return;
  for (const [path, message] of Object.entries(checkItems(v.items ?? []))) ctx.addIssue({ code: 'custom', message, path: path.split('.') });
});

function Editor({ procedure }: { procedure?: Procedure }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const body = useRef<HTMLFormElement>(null);
  const publish = useRef(false);
  const [tab, setTab] = useState<'procedure' | 'settings'>('procedure');
  const [openId, setOpenId] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [known] = useState<Known>(() => {
    const empty: Known = { picks: new Map(), files: new Map() };
    return procedure ? learn(empty, procedure) : empty;
  });
  const isPublished = !!procedure?.publishedVersion;
  const form = useRecordForm({
    start: valuesOf(procedure),
    version: procedure?.version,
    labels: { name: 'Name', description: 'Description', items: 'Fields', scoring: 'Scoring', goal: 'Goal', categories: 'Categories', teams: 'Teams in Charge', locations: 'Locations', assets: 'Assets' },
    toInput: ({ goal, categories, teams, locations, assets, ...v }) => ({
      ...v,
      goal: v.scoring && goal.trim() ? Number(goal) : null,
      categoryIds: idsOf(categories),
      teamIds: idsOf(teams),
      locationIds: idsOf(locations),
      assetIds: idsOf(assets),
      publish: publish.current || isPublished,
    }),
    schema,
    save: (input) => api<Procedure>(procedure ? `/procedures/${procedure.id}` : '/procedures', { method: procedure ? 'PATCH' : 'POST', body: input }),
    latest: async () => {
      const p = await api<Procedure>(`/procedures/${procedure!.id}`);
      learn(known, p);
      return { values: valuesOf(p), version: p.version };
    },
    onSaved: (p) => {
      client.setQueryData(['procedures', 'one', p.id], p);
      refresh(client, 'procedure');
      toast(p.publishedVersion ? 'Procedure published' : 'Draft saved');
      void navigate(`/procedures/${p.id}${p.publishedVersion ? '' : '?tab=drafts'}`);
    },
  });
  const { values: v, set, errors: e } = form;
  const { items } = v;
  const submit = (asPublished: boolean) => {
    publish.current = asPublished;
    void form.submit();
  };

  // Shows the first thing that needs attention, wherever it is.
  useEffect(() => {
    const paths = Object.keys(e);
    if (!form.failures || !paths.length) return;
    const first = items[Math.min(...paths.filter((k) => k.startsWith('items.')).map((k) => Number(k.split('.')[1])))];
    setTab(first || e.name || e.description || e.items ? 'procedure' : 'settings');
    if (first && !e.name) setOpenId(first.id);
    const timer = setTimeout(() => body.current?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')?.focus());
    return () => clearTimeout(timer);
  }, [form.failures]);

  const change = (next: Item[]) => {
    const { items: settled, dropped } = settle(next);
    set('items', settled);
    if (!dropped.length) return;
    toast(`${dropped.map((d) => `“${d}”`).join(', ')} no longer ${dropped.length === 1 ? 'has its condition' : 'have their conditions'}. The answer it waited for is gone or now comes later.`);
  };
  /** New items go below the open one. */
  const add = (item: Item) => {
    const open = items.findIndex((i) => i.id === openId);
    const at = open < 0 ? items.length : open + 1;
    change([...items.slice(0, at), item, ...items.slice(at)]);
    setOpenId(item.id);
  };
  const move = (at: number, by: 1 | -1) => {
    const next = [...items];
    next.splice(at + by, 0, ...next.splice(at, 1));
    change(next);
  };
  const errorsAt = (n: number) => Object.fromEntries(Object.entries(e).flatMap(([k, message]) => (k.startsWith(`items.${n}.`) ? [[k.split('.')[2]!, message]] : [])));

  const title = procedure ? 'Edit Procedure' : 'New Procedure Template';
  const tools = [
    { label: 'Field', icon: Plus, make: () => newField('checkbox', v.scoring) },
    { label: 'Heading', icon: Heading, make: () => newTitle('heading') },
    { label: 'Section', icon: Rows3, make: () => newTitle('section') },
    { label: 'Procedure', icon: ListTree, make: newNested },
  ];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-[61px] shrink-0 items-center gap-3 border-b border-line px-4 max-md:h-auto max-md:flex-wrap max-md:gap-2 max-md:px-2 max-md:pt-2">
        <IconButton label="Back" onClick={() => void navigate(procedure ? `/procedures/${procedure.id}${isPublished ? '' : '?tab=drafts'}` : '/procedures')}><ChevronLeft size={20} aria-hidden /></IconButton>
        <h1 className="w-56 truncate font-medium max-md:w-auto max-md:flex-1 max-md:basis-[calc(100%-60px)]">{v.name || title}</h1>
        <div className="mx-auto w-[400px] self-end max-md:order-last max-md:mx-0 max-md:w-full"><Tabs<typeof tab> fill label="Editor" value={tab} onChange={setTab} tabs={[{ value: 'procedure', label: 'Procedure' }, { value: 'settings', label: 'Settings' }]} /></div>
        {form.uploading && <span role="status" className="text-muted">Uploading…</span>}
        <Button variant="text" className="max-md:ml-auto" onClick={() => setPreviewing(true)}>Preview</Button>
        {!isPublished && <Button variant="outline" disabled={form.uploading} pending={form.pending && !publish.current} onClick={() => submit(false)}>Save Draft</Button>}
        <Button disabled={form.uploading} pending={form.pending && (publish.current || isPublished)} onClick={() => submit(true)}>{isPublished ? 'Publish Changes' : 'Publish'}</Button>
      </header>
      <UploadContext value={form.trackUpload}>
        <form ref={body} aria-label={title} noValidate onSubmit={(x) => x.preventDefault()} className="relative min-h-0 flex-1 overflow-y-auto bg-canvas py-8 max-md:py-4">
          <div className="mx-auto flex w-[860px] max-w-full items-start gap-4 px-4 max-md:flex-col max-md:items-stretch max-md:px-3">
            <div className="flex min-w-0 flex-1 flex-col gap-4 max-md:flex-none">
              <SaveNotices form={form} />
              {tab === 'procedure' ? (
                <>
                  <div className="flex flex-col gap-5 rounded border border-line bg-white p-5">
                    <TitleInput label="Name" placeholder="Enter Procedure Name" autoFocus={!procedure} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
                    <TextArea label="Description" placeholder="Add a description" rows={2} value={v.description} onChange={(x) => set('description', x)} error={e.description} />
                  </div>
                  {e.items && <p role="alert" tabIndex={-1} className="text-danger">{e.items}</p>}
                  {items.length ? (
                    <ol aria-label="Items" className="flex flex-col gap-3">
                      {items.map((item, n) => (
                        <ItemCard key={item.id} items={items} at={n} errors={errorsAt(n)} scoring={v.scoring} known={known} open={item.id === openId} onOpen={() => setOpenId(item.id)}
                          onChange={(next) => (typeof next === 'function' ? set('items', (list) => list.map((i) => (i.id === item.id ? next(i) : i))) : change(items.map((i) => (i.id === item.id ? next : i))))}
                          onMove={(by) => move(n, by)}
                          onCopy={() => add({ ...item, id: newId() })}
                          onDelete={() => (change(items.filter((i) => i.id !== item.id)), setOpenId(null))} />
                      ))}
                    </ol>
                  ) : <p className="py-6 text-center text-muted">Add the first field, heading or section.</p>}
                </>
              ) : (
                <div className="flex flex-col gap-7 rounded border border-line bg-white p-5">
                  <RecordPicker label="Categories" source={categorySource} multiple value={v.categories} onChange={(x) => set('categories', x)} error={e.categoryIds} />
                  <RecordPicker label="Teams in Charge" source={teamSource} multiple value={v.teams} onChange={(x) => set('teams', x)} error={e.teamIds} />
                  <RecordPicker label="Locations" source={locationSource} multiple value={v.locations} onChange={(x) => set('locations', x)} error={e.locationIds} />
                  <RecordPicker label="Assets" source={assetSource} multiple value={v.assets} onChange={(x) => set('assets', x)} error={e.assetIds} />
                  <div className="flex flex-col gap-3">
                    <span className="flex items-center gap-3">
                      <Toggle label="Scoring" checked={v.scoring} onChange={(scoring) => {
                        set('scoring', scoring);
                        if (scoring) set('items', (list) => list.map((i) => (isField(i) ? withScores(i) : i)));
                      }} />
                      <span className="font-semibold">Scoring</span>
                    </span>
                    <p className="text-muted">Checkboxes, multiple choices, checklists and inspection checks earn points. Set the points on each field.</p>
                    {v.scoring && <Input label="Goal (%)" type="number" min={1} max={100} placeholder="No goal" hint="A lower score offers to create a corrective work order." value={v.goal} onChange={(x) => set('goal', x)} error={e.goal} className="max-w-40" />}
                  </div>
                </div>
              )}
            </div>
            {tab === 'procedure' && (
              <div role="toolbar" aria-label="Add" className="sticky top-0 flex w-24 shrink-0 flex-col rounded border border-line bg-white p-1 shadow-sm max-md:top-auto max-md:bottom-0 max-md:z-10 max-md:w-full max-md:flex-row max-md:shadow-lg">
                {tools.map(({ label, icon: Icon, make }) => (
                  <button key={label} type="button" disabled={items.length >= MAX_ITEMS} onClick={() => add(make())} className="flex flex-col items-center gap-1 rounded px-2 py-2.5 text-[13px] font-medium text-primary max-md:flex-1 max-md:px-1 max-md:py-2 hover:bg-tint disabled:opacity-50"><Icon size={18} aria-hidden />{label}</button>
                ))}
              </div>
            )}
          </div>
        </form>
      </UploadContext>
      <Dialog wide open={previewing} onClose={() => setPreviewing(false)} title={v.name || 'Preview'}><Preview items={items} known={known} /></Dialog>
      <DiscardDialog form={form} />
    </div>
  );
}

/** Can be tried out; nothing is saved. */
function Preview({ items, known }: { items: Item[]; known: Known }) {
  const [trying, setTrying] = useState(true);
  const [answers, setAnswers] = useState<Answers>({});
  const named: Named = { files: [...known.files.values()], people: [], teams: [], meters: [...known.picks.values()].map((p) => ({ id: p.id, name: p.name, deleted: false, unit: p.detail ?? '' })) };
  return (
    <div className="flex flex-col gap-4">
      <Checkbox label="Hide fields until their condition is met" checked={trying} onChange={setTrying} />
      {trying
        ? <ProcedureView items={items} named={named} answers={answers} onAnswer={(f, a) => setAnswers((all) => ({ ...all, [f.id]: a }))} canAttach={false} />
        : <ProcedureView items={items} named={named} />}
    </div>
  );
}

export const NewProcedure = () => <Allowed needs="procedure.create"><Editor /></Allowed>;

export function EditProcedure() {
  const id = useParams().id!;
  const may = useMay();
  // Loaded once: what others save meanwhile must not replace what is being typed.
  const { data, error, refetch } = useQuery({ queryKey: ['procedure-editor', id], queryFn: () => api<Procedure>(`/procedures/${id}`), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  if (!data) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />;
  if (!may('procedure', 'edit', data)) return <EmptyState icon={Lock} title="You do not have access to this page." />;
  return <Editor key={id} procedure={data} />;
}
