import { ClipboardList, MapPin, Network, Wrench } from 'lucide-react';
import type { Plan } from '@shared/contracts/plan';
import { inWords, valueText } from '@shared/meters';
import type { Kind } from '../../ui/detail/record';

export const planKind: Kind = { entity: 'plan', name: 'Maintenance Plan', path: '/plans', resource: 'plans' };
export const PlanIcon = Wrench;
export const TasksIcon = ClipboardList;

export const MODE: Record<Plan['mode'], { label: string; hint: string }> = {
  fixed: { label: 'Fixed Dates', hint: 'The dates stay the same, whether the last work was done early or late.' },
  floating: { label: 'From Last Time', hint: 'The next work is made when the last is done. When that was late or early, all later dates move along.' },
};

export const placeOf = (t: Plan['targets'][number]) => t.asset ?? t.location;
export const PLACE = { asset: { label: 'Asset', icon: Network, path: '/assets' }, location: { label: 'Location', icon: MapPin, path: '/locations' } } as const;

/** As in "Every month or every 250 hours, whichever comes first". */
export function oftenText({ time, usage }: Pick<Plan['intervals'][number], 'time' | 'usage'>, unit: string): string {
  const amount = usage !== null && valueText(usage, unit).trim();
  if (!time) return `Every ${amount}`;
  return amount ? `${inWords(time)} or every ${amount}, whichever comes first` : inWords(time);
}

/** The titles of some sets of tasks, as on the work order for them. */
export const titlesOf = (intervals: { id: string; title: string }[], ids: string[]) => intervals.filter((i) => ids.includes(i.id)).map((i) => i.title || 'Untitled').join(', ');
