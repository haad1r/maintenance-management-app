import { ASSET_STATUSES, type AssetStatus } from '@shared/contracts/asset';
import { ACTION_KINDS, ACTION_NEEDS, type Action, type ActionKind, type Automation } from '@shared/contracts/automation';
import { PRIORITIES, type Priority } from '@shared/contracts/workorder';
import { useMe } from '../../api';
import { Input, RadioGroup, Select, TextArea } from '../../ui/controls';
import { SuggestInput } from '../../ui/form/fields';
import { numberIn } from '../../ui/form/numbers';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, peopleSource, personItem, type PickItem, refItem, teamItem, templateSource } from '../../ui/pickers/sources';
import { PRIORITY } from '../../ui/workorder';
import { ASSET_STATUS, DOWNTIME } from '../assets/status';
import { ACTION } from './common';
import { AddButton, errorsOf, type Keyed, keyed, Row, Step } from './Step';

/** Holds the fields of every kind, so that only those of its own are sent. */
export interface ActionText {
  kind: ActionKind;
  template: PickItem[];
  title: string;
  description: string;
  priority: Priority;
  /** People and teams together. */
  who: PickItem[];
  dueInDays: string;
  status: AssetStatus['status'];
  downtimeType: 'planned' | 'unplanned' | '';
  reason: string;
  message: string;
}
const EMPTY: Omit<ActionText, 'kind'> = { template: [], title: '', description: '', priority: 'none', who: [], dueInDays: '', status: 'online', downtimeType: '', reason: '', message: '' };

export function actionText(a: Action, { people, teams, templates }: Pick<Automation, 'people' | 'teams' | 'templates'>): Keyed<ActionText> {
  const who = (userIds: string[], teamIds: string[]) => [...people.filter((p) => userIds.includes(p.id)).map(personItem), ...teams.filter((t) => teamIds.includes(t.id)).map(teamItem)];
  switch (a.kind) {
    case 'create_workorder': {
      const { templateId, assigneeIds, teamIds, dueInDays, ...same } = a;
      return keyed({ ...EMPTY, ...same, template: templates.filter((t) => t.id === templateId).map(refItem), who: who(assigneeIds, teamIds), dueInDays: dueInDays?.toString() ?? '' });
    }
    case 'change_asset_status': return keyed({ ...EMPTY, ...a, downtimeType: a.downtimeType ?? '' });
    case 'notify': return keyed({ ...EMPTY, kind: a.kind, message: a.message, who: who(a.userIds, a.teamIds) });
    default: return keyed({ ...EMPTY, ...a });
  }
}

export function actionInput({ kind, template, title, description, priority, who, dueInDays, status, downtimeType, reason, message }: ActionText): object {
  const people = idsOf(who.filter((w) => w.kind !== 'team'));
  const teamIds = idsOf(who.filter((w) => w.kind === 'team'));
  switch (kind) {
    case 'create_workorder': return { kind, templateId: template[0]?.id ?? null, title, description, priority, assigneeIds: people, teamIds, dueInDays: dueInDays.trim() ? numberIn(dueInDays) : null };
    case 'create_request': return { kind, title, description, priority };
    case 'change_asset_status': return { kind, status, downtimeType: status === 'offline' ? downtimeType || null : null, reason: status === 'offline' ? reason : '' };
    case 'notify': return { kind, userIds: people, teamIds, message };
  }
}

function Fields({ value: a, set, errors: e }: { value: ActionText; set(patch: Partial<ActionText>): void; errors: Record<string, string> }) {
  if (a.kind === 'notify') {
    return (
      <>
        <RecordPicker label="Who to Tell" mustChoose multiple source={peopleSource} value={a.who} onChange={(who) => set({ who })} error={e.userIds ?? e.teamIds} />
        <TextArea label="Message" required rows={2} value={a.message} onChange={(message) => set({ message })} error={e.message} hint="The meter and its reading are named above it. Only people who may open meters get it." />
      </>
    );
  }
  if (a.kind === 'change_asset_status') {
    return (
      <>
        <div className="w-56 max-md:w-full"><Select label="New Status" value={a.status} options={ASSET_STATUSES.map((s) => ({ value: s, label: ASSET_STATUS[s] }))} onChange={(status) => set({ status })} /></div>
        {a.status === 'offline' && (
          <>
            <div className="flex flex-col gap-1.5"><span className="font-semibold">Downtime Type</span><RadioGroup label="Downtime Type" value={a.downtimeType} onChange={(downtimeType) => set({ downtimeType })} options={(['planned', 'unplanned'] as const).map((v) => ({ value: v, label: DOWNTIME[v] }))} error={e.downtimeType} /></div>
            <SuggestInput label="Reason" kind="downtime_reasons" value={a.reason} onChange={(reason) => set({ reason })} error={e.reason} />
          </>
        )}
      </>
    );
  }
  const isOrder = a.kind === 'create_workorder';
  return (
    <>
      <Input label="Title" required value={a.title} maxLength={250} onChange={(title) => set({ title })} error={e.title} />
      {isOrder && <RecordPicker label="Work Order Template" placeholder="None" source={templateSource} value={a.template} onChange={(template) => set({ template })} error={e.templateId} />}
      <TextArea label="Description" rows={2} value={a.description} onChange={(description) => set({ description })} error={e.description} hint={isOrder && a.template.length ? 'The template fills in what you leave empty here. The reading is added at the end.' : 'The reading is added at the end.'} />
      <div className="flex flex-col gap-1.5"><span className="font-semibold">Priority</span><RadioGroup label="Priority" value={a.priority} onChange={(priority) => set({ priority })} options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY[p].label }))} /></div>
      {isOrder && (
        <>
          <RecordPicker label="Assign To" multiple source={peopleSource} value={a.who} onChange={(who) => set({ who })} error={e.assigneeIds ?? e.teamIds} />
          <div className="w-44 max-md:w-full"><Input label="Due After (days)" inputMode="numeric" placeholder="No due date" value={a.dueInDays} onChange={(dueInDays) => set({ dueInDays })} error={e.dueInDays} /></div>
        </>
      )}
    </>
  );
}

export function Actions({ value, onChange, errors }: { value: Keyed<ActionText>[]; onChange(v: Keyed<ActionText>[]): void; errors: Record<string, string> }) {
  const { permissions } = useMe();
  const offered = ACTION_KINDS.filter((k) => permissions.includes(ACTION_NEEDS[k])).map((kind) => ({ kind, ...ACTION[kind] }));
  return (
    <Step title="Actions" hint="Done in this order, for the asset and the location of the meter." error={errors.actions} add={<AddButton label="Add Action" choices={offered} onAdd={(kind) => onChange([...value, keyed({ ...EMPTY, kind })])} />}>
      {value.map((a, n) => {
        const e = errorsOf(errors, 'actions', n);
        return (
          <Row key={a.key} name={`Action ${n + 1}`} title={ACTION[a.kind].label} icon={ACTION[a.kind].icon} error={e['']} onRemove={() => onChange(value.filter((x) => x.key !== a.key))}>
            <Fields value={a} errors={e} set={(patch) => onChange(value.map((x) => (x.key === a.key ? { ...x, ...patch } : x)))} />
          </Row>
        );
      })}
    </Step>
  );
}
