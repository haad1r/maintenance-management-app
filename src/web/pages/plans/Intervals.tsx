import type { Plan } from '@shared/contracts/plan';
import { Input, RadioGroup, TextArea } from '../../ui/controls';
import { bigNumberIn } from '../../ui/form/numbers';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { type PickItem, procedureSource, refItem } from '../../ui/pickers/sources';
import { AddButton, errorsOf, Row, Step } from '../automations/Step';
import { PeriodField, periodInput, type PeriodText, periodText } from '../meters/PeriodField';
import { TasksIcon } from './common';

export interface IntervalText {
  id: string;
  title: string;
  description: string;
  procedure: PickItem[];
  by: 'time' | 'usage' | 'both';
  period: PeriodText;
  usage: string;
}
const MONTHLY = periodText({ every: 1, unit: 'month' });
export const newInterval = (): IntervalText => ({ id: crypto.randomUUID(), title: '', description: '', procedure: [], by: 'time', period: MONTHLY, usage: '' });
export const intervalText = (i: Plan['intervals'][number]): IntervalText => ({
  id: i.id,
  title: i.title,
  description: i.description,
  procedure: i.procedure ? [refItem(i.procedure)] : [],
  by: !i.time ? 'usage' : i.usage === null ? 'time' : 'both',
  period: i.time ? periodText(i.time) : MONTHLY,
  usage: i.usage === null ? '' : String(i.usage),
});
export const intervalInput = ({ id, title, description, procedure, by, period, usage }: IntervalText) => ({
  id,
  title,
  description,
  procedureId: procedure[0]?.id ?? null,
  time: by === 'usage' ? null : periodInput(period),
  usage: by === 'time' ? null : bigNumberIn(usage),
});

export function Intervals({ value, onChange, errors }: { value: IntervalText[]; onChange(v: IntervalText[]): void; errors: Record<string, string> }) {
  return (
    <Step title="What to Do, and How Often" hint="What falls on the same day becomes one work order." error={errors.intervals} add={<AddButton label="Add Tasks" choices={[{ kind: 'tasks', label: 'Tasks', icon: TasksIcon }]} onAdd={() => onChange([...value, newInterval()])} />}>
      {value.map((i, n) => {
        const e = errorsOf(errors, 'intervals', n);
        const set = (part: Partial<IntervalText>) => onChange(value.map((x) => (x.id === i.id ? { ...x, ...part } : x)));
        return (
          <Row key={i.id} name={`Tasks ${n + 1}`} title={i.title || 'Tasks'} icon={TasksIcon} error={e['']} onRemove={() => onChange(value.filter((x) => x.id !== i.id))}>
            <Input label="Title" required placeholder="For example, Monthly" value={i.title} onChange={(title) => set({ title })} error={e.title} />
            <div className="flex flex-col gap-1.5">
              <span className="font-semibold">Repeats By</span>
              <RadioGroup<IntervalText['by']> label="Repeats By" value={i.by} onChange={(by) => set({ by })} options={[{ value: 'time', label: 'Time' }, { value: 'usage', label: 'Usage' }, { value: 'both', label: 'Whichever Comes First' }]} />
            </div>
            {i.by !== 'usage' && <PeriodField none={null} value={i.period} onChange={(period) => set({ period })} error={e.time} />}
            {i.by !== 'time' && <div className="max-w-60"><Input label="After (meter units)" inputMode="decimal" placeholder="For example, 250" value={i.usage} onChange={(usage) => set({ usage })} error={e.usage} /></div>}
            <TextArea label="Description" placeholder="What has to be done" value={i.description} onChange={(description) => set({ description })} error={e.description} />
            <RecordPicker label="Procedure" source={procedureSource} value={i.procedure} onChange={(procedure) => set({ procedure })} error={e.procedureId} />
          </Row>
        );
      })}
    </Step>
  );
}
