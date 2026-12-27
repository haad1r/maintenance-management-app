import type { WorkOrder } from '@shared/contracts/workorder';
import type { WorkloadDay } from '@shared/contracts/workload';
import { addDays, daysBetween } from '@shared/recurrence';

/** Someone's day, where work is dragged from or to. */
export interface Spot {
  date: string;
  personId: string;
}

/** Puts the due date on this day. The start moves by as much, and never comes after it. */
export function datesFor({ startDate, dueDate }: Pick<WorkOrder, 'startDate' | 'dueDate'>, due: string): { dueDate: string; startDate?: string } {
  if (!startDate) return { dueDate: due };
  const start = addDays(startDate, dueDate ? daysBetween(dueDate, due) : 0);
  return { dueDate: due, startDate: start > due ? due : start };
}

/** What changes when work is dropped on someone's day. From another day it moves by as many days; from the list it becomes due on that day. */
export function placed(wo: Pick<WorkOrder, 'startDate' | 'dueDate' | 'assignees'>, to: Spot, from?: Spot) {
  const due = from && wo.dueDate ? addDays(wo.dueDate, daysBetween(from.date, to.date)) : to.date;
  const others = wo.assignees.map((a) => a.id).filter((id) => id !== to.personId && id !== from?.personId);
  return { ...datesFor(wo, due), assigneeIds: [...others, to.personId] };
}

/** How full a day is. Nothing fits on a day off. */
export function fullness({ capacityMinutes, plannedMinutes }: Pick<WorkloadDay, 'capacityMinutes' | 'plannedMinutes'>): { percent: number; left: number; over: boolean } {
  const left = capacityMinutes - plannedMinutes;
  return { percent: capacityMinutes ? Math.min(100, Math.round((plannedMinutes / capacityMinutes) * 100)) : plannedMinutes ? 100 : 0, left, over: left < 0 };
}

export const sumOf = (days: WorkloadDay[]) => days.reduce((sum, d) => ({ capacityMinutes: sum.capacityMinutes + d.capacityMinutes, plannedMinutes: sum.plannedMinutes + d.plannedMinutes }), { capacityMinutes: 0, plannedMinutes: 0 });
