import { createEvent, fireEvent, screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { routes } from '../../src/web/app';
import { pattern } from '../../src/web/pages/people/Rotations';
import { datesFor, fullness, placed } from '../../src/web/pages/workorders/workload';
import { Fail, renderRoutes, stubServer } from '../helpers/web';

const person = (id: string, name: string) => ({ id, name, avatarUrl: null, active: true });
const PAT = person('11111111-1111-4111-8111-111111111111', 'Pat');
const LEE = person('22222222-2222-4222-8222-222222222222', 'Lee');
const W = '33333333-3333-4333-8333-333333333333';
const U = '44444444-4444-4444-8444-444444444444';
const order = (id: string, title: string, more = {}) => ({
  id, number: 7, title, description: '', status: 'open', priority: 'high', location: null, asset: null, assignees: [PAT], teams: [], estimatedMinutes: 600, dueDate: '2026-12-16', dueTime: null, startDate: null, startTime: null,
  recurrence: null, overdue: false, unread: false, categories: [], vendors: [], createdBy: null, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 4, ...more,
});
const dates = [14, 15, 16, 17, 18, 19, 20].map((d) => `2026-12-${d}`);
const days = (full: Record<string, number> = {}) => dates.map((date, i) => ({ date, capacityMinutes: i < 5 ? 480 : 0, plannedMinutes: full[date] ?? 0, work: full[date] ? [{ id: W, minutes: full[date] }] : [] }));
const week = { from: dates[0], to: dates[6], people: [{ person: PAT, days: days({ '2026-12-16': 600 }) }, { person: LEE, days: days() }], work: [order(W, 'Paint')], total: 1, counts: { open: 1, on_hold: 0, in_progress: 0, done: 0 }, unscheduled: 1 };
const server = (more = {}) => stubServer({ 'GET /workorders/workload': week, 'GET /workorders/unscheduled': { items: [order(U, 'Leak', { dueDate: null, assignees: [], estimatedMinutes: null })], total: 1 }, 'GET /choices/:kind': { items: [] }, 'PATCH /workorders/:id': order(W, 'Paint'), ...more });
const open = () => renderRoutes(routes, '/workorders?view=workload&on=2026-12-16');

/** jsdom has no drag data of its own. */
function drag(from: HTMLElement, to: HTMLElement) {
  const kept: Record<string, string> = {};
  const dataTransfer = { setData: (k: string, v: string) => void (kept[k] = v), getData: (k: string) => kept[k] ?? '', effectAllowed: '' };
  for (const [name, target] of [['dragStart', from], ['dragOver', to], ['drop', to]] as const) {
    const event = createEvent[name](target);
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    fireEvent(target, event);
  }
}

test('moving keeps how long work lasts, and who else is on it', () => {
  const wo = { startDate: '2026-12-14', dueDate: '2026-12-16', assignees: [PAT, LEE] };
  expect(placed(wo, { date: '2026-12-18', personId: PAT.id }, { date: '2026-12-15', personId: PAT.id })).toEqual({ dueDate: '2026-12-19', startDate: '2026-12-17', assigneeIds: [LEE.id, PAT.id] });
  expect(placed({ ...wo, assignees: [PAT] }, { date: '2026-12-16', personId: LEE.id }, { date: '2026-12-16', personId: PAT.id })).toEqual({ dueDate: '2026-12-16', startDate: '2026-12-14', assigneeIds: [LEE.id] });
  expect(placed({ startDate: null, dueDate: null, assignees: [] }, { date: '2026-12-16', personId: LEE.id })).toEqual({ dueDate: '2026-12-16', assigneeIds: [LEE.id] });
  expect(datesFor({ startDate: '2026-12-20', dueDate: null }, '2026-12-16')).toEqual({ dueDate: '2026-12-16', startDate: '2026-12-16' });
});

test('a day off is full as soon as there is work on it', () => {
  expect(fullness({ capacityMinutes: 0, plannedMinutes: 0 })).toEqual({ percent: 0, left: 0, over: false });
  expect(fullness({ capacityMinutes: 0, plannedMinutes: 30 })).toEqual({ percent: 100, left: -30, over: true });
  expect(pattern([600, 600, 0])).toBe('2 days of 10h, then 1 day off');
});

test('the week shows who has too much, and work can be dragged to someone else', async () => {
  const calls = server();
  const { user } = open();
  const busy = await screen.findByRole('cell', { name: /^Pat, 12\/16/ });
  expect(within(busy).getByText('2h over')).toBeVisible();
  expect(within(screen.getByRole('cell', { name: /^Lee, 12\/17/ })).getByText('8h left')).toBeVisible();
  drag(within(busy).getByRole('link', { name: /Paint/ }), screen.getByRole('cell', { name: /^Lee, 12\/17/ }));
  await vi.waitFor(() => expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ version: 4, dueDate: '2026-12-17', assigneeIds: [LEE.id] }));
  await user.click(screen.getByRole('button', { name: 'Review' }));
  drag(await screen.findByRole('link', { name: /Leak/ }), screen.getByRole('cell', { name: /^Pat, 12\/18/ }));
  await vi.waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')[1]?.body).toEqual({ version: 4, dueDate: '2026-12-18', assigneeIds: [PAT.id] }));
});

test('the same can be done without dragging, and a refusal says why', async () => {
  const calls = server({ 'PATCH /workorders/:id': new Fail(409, 'stale', 'Someone else changed this.') });
  const { user } = open();
  await user.click(await screen.findByRole('button', { name: 'Schedule Paint' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(/Due Date/), { target: { value: '2026-12-21' } });
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  expect(await dialog.findByRole('alert')).toBeVisible();
  expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ version: 4, dueDate: '2026-12-21', assigneeIds: [PAT.id], teamIds: [] });
});

test('something dragged in from elsewhere is ignored', async () => {
  const calls = server();
  open();
  const cell = await screen.findByRole('cell', { name: /^Lee, 12\/17/ });
  for (const text of ['https://example.com', '"x"', 'null', '']) {
    const event = createEvent.drop(cell);
    Object.defineProperty(event, 'dataTransfer', { value: { getData: () => text } });
    fireEvent(cell, event);
  }
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
});

test('a rotation is written as hours per day, with empty days off', async () => {
  const calls = stubServer({ 'GET /rotations': { items: [{ id: W, name: 'Nights', startDate: '2026-12-14', minutes: [600, 600, 0], members: [PAT], version: 1 }], total: 1 }, 'POST /rotations': { id: U } });
  const { user } = renderRoutes(routes, '/settings/teammates/rotations');
  expect(await screen.findByText('2 days of 10h, then 1 day off')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'New Rotation' }));
  const dialog = within(await screen.findByRole('dialog'));
  await user.type(dialog.getByLabelText(/Name/), 'Days');
  fireEvent.change(dialog.getByLabelText(/First Day/), { target: { value: '2026-12-14' } });
  const second = dialog.getByLabelText('Day 2 (Tue)');
  await user.clear(second);
  await user.type(second, 'soon');
  await user.click(dialog.getByRole('button', { name: 'Create' }));
  expect(await dialog.findByText('Enter a time such as 8h.')).toBeVisible();
  await user.clear(second);
  await user.type(second, '7h 30m');
  await user.click(dialog.getByRole('button', { name: 'Remove day 7' }));
  await user.click(dialog.getByRole('button', { name: 'Create' }));
  await vi.waitFor(() => expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ name: 'Days', startDate: '2026-12-14', minutes: [480, 450, 480, 480, 480, 0], memberIds: [] }));
});
