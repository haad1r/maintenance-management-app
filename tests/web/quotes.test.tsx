import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ROLE_PRESETS } from '../../src/shared/permissions';
import { routes } from '../../src/web/app';
import { Fail, meAs, renderRoutes, stubServer } from '../helpers/web';

const Q = '11111111-1111-4111-8111-111111111111';
const CEDAR = '22222222-2222-4222-8222-222222222222';
const FILTER = '33333333-3333-4333-8333-333333333333';
const ref = (id: string, name: string) => ({ id, name, deleted: false });
const lines = [
  { kind: 'labour', part: null, description: 'Fitting', quantity: 1.5, unitCents: 6000, totalCents: 9000 },
  { kind: 'part', part: ref(FILTER, 'Air filter'), description: 'Air filter', quantity: 2, unitCents: 1500, totalCents: 3000 },
];
const amounts = { taxPercent: 10, subtotalCents: 12_000, taxCents: 1200, totalCents: 13_200 };
const quote = {
  ...amounts, lines, id: Q, number: 12, title: 'New boiler', customer: ref(CEDAR, 'Cedar Hall'), request: null, status: 'draft', terms: '', notes: '', validUntil: null, expired: false, customerOrderNumber: '', token: null,
  sentAt: null, signedName: null, signature: null, decidedAt: null, decidedBy: null, denyReason: '', workOrder: null, createdBy: null, createdAt: '2026-12-15T20:40:00Z', updatedAt: '2026-12-15T20:40:00Z', version: 4,
};
const customer = { id: CEDAR, name: 'Cedar Hall', contacts: [{ name: 'Chris', role: '', email: 'chris@example.com', phone: '' }, { name: 'Sam', role: '', email: 'sam@example.com', phone: '' }, { name: 'No mail', role: '', email: '', phone: '5' }] };
const page = (...items: object[]) => ({ items, total: items.length });
const server = (more = {}) => stubServer({ 'GET /quotes': page(quote), [`GET /quotes/${Q}`]: quote, 'GET /customers': page(customer), [`GET /customers/${CEDAR}`]: customer, 'GET /choices/:kind': { items: [] }, ...more });
const pub = { ...amounts, lines: lines.map(({ part, ...l }) => l), organization: { name: 'Corner Shop', address: '', hasLogo: false, timeZone: 'America/New_York', dateFormat: 'MM/DD/YYYY', currency: 'EUR' }, number: 12, title: 'New boiler', customer: 'Cedar Hall', status: 'sent', terms: '', validUntil: '2026-12-20', expired: false, customerOrderNumber: '', sentAt: '2026-12-15T20:40:00Z', signedName: null, decidedAt: null, version: 5 };
afterEach(() => vi.restoreAllMocks());

test('a new quote shows its total while it is filled in, and sends whole cents', async () => {
  const calls = server({ 'POST /quotes': quote });
  const { user } = renderRoutes(routes, '/quotes/create');
  await user.type(await screen.findByLabelText('Title'), 'New boiler');
  const form = within(screen.getByRole('form', { name: 'New Quote' }));
  await user.click(form.getByRole('button', { name: 'Customer' }));
  await user.click(await screen.findByRole('option', { name: 'Cedar Hall' }));
  const item = within(form.getByRole('group', { name: 'Item 1' }));
  await user.type(item.getByLabelText(/Description/), 'Fitting');
  await user.clear(item.getByLabelText(/Hours/));
  await user.type(item.getByLabelText(/Hours/), '2.5');
  await user.type(item.getByLabelText(/Price per Hour/), '12.99');
  await user.type(form.getByLabelText(/Tax/), '8.875');
  expect(form.getByText('$35.36')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Create' }));
  await vi.waitFor(() => expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ customerId: CEDAR, taxPercent: 8.875, lines: [{ kind: 'labour', description: 'Fitting', quantity: 2.5, unitCents: 1299 }] }));
});

test('sending writes only to the contacts that stay chosen', async () => {
  let now: object = quote;
  const calls = server({ [`GET /quotes/${Q}`]: () => now, [`POST /quotes/${Q}/send`]: () => (now = { ...quote, status: 'sent', token: 'tok', version: 5 }) });
  const { user } = renderRoutes(routes, `/quotes/${Q}`);
  await user.click(await screen.findByRole('button', { name: 'Send Quote' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(await dialog.findAllByRole('checkbox')).toHaveLength(2);
  await user.click(dialog.getByRole('checkbox', { name: /Sam/ }));
  await user.click(dialog.getByRole('button', { name: 'Send' }));
  expect(await screen.findByRole('button', { name: 'Mark as Approved' })).toBeVisible();
  expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ version: 4, emails: ['chris@example.com'] });
});

test('an approved quote fills in the work order made from it', async () => {
  const calls = server({ [`GET /quotes/${Q}`]: { ...quote, status: 'approved' }, 'GET /parts': page(), 'POST /workorders': { id: 'w', number: 1 } });
  const { user } = renderRoutes(routes, `/quotes/${Q}`);
  await user.click(await screen.findByRole('button', { name: 'Create Work Order' }));
  expect(await screen.findByLabelText('Title')).toHaveValue('New boiler');
  await user.click(screen.getByRole('button', { name: 'Create' }));
  await vi.waitFor(() => expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ quoteId: Q, customerId: CEDAR, estimatedMinutes: 90, parts: [{ partId: FILTER, quantity: 2 }] }));
});

test('who may only look at quotes gets no buttons to send or answer them', async () => {
  server({ 'GET /me': { ...meAs('full_user'), permissions: ROLE_PRESETS.full_user.permissions.filter((p) => !p.startsWith('quote.') || p === 'quote.view') } });
  renderRoutes(routes, `/quotes/${Q}`);
  await screen.findByRole('heading', { name: 'New boiler' });
  expect(screen.queryByRole('button', { name: 'Send Quote' })).toBeNull();
});

test('the customer approves with a name and a signature', async () => {
  const pen = { clearRect: vi.fn(), fillText: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
  const calls = stubServer({ 'GET /public/quotes/tok': pub, 'POST /public/quotes/tok': { ...pub, status: 'approved', signedName: 'Chris', decidedAt: '2026-12-15T21:00:00Z' } });
  const { user } = renderRoutes(routes, '/quote/tok');
  expect(await screen.findByText('€132.00')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Approve' }));
  const dialog = within(await screen.findByRole('dialog'));
  await user.click(dialog.getByRole('button', { name: 'Approve' }));
  expect(await dialog.findByText('Enter your name.')).toBeVisible();
  expect(dialog.getByText(/Sign above/)).toBeVisible();
  await user.type(dialog.getByLabelText(/Your Name/), 'Chris');
  fireEvent.change(dialog.getByLabelText(/type/i), { target: { value: 'Chris' } });
  await user.click(dialog.getByRole('button', { name: 'Save Signature' }));
  await user.click(dialog.getByRole('button', { name: 'Approve' }));
  expect(await screen.findByText(/Approved by Chris on/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ status: 'approved', version: 5, name: 'Chris', signature: 'data:image/png;base64,AAAA' });
});

test('an expired quote cannot be answered, and one taken back says so', async () => {
  stubServer({ 'GET /public/quotes/old': { ...pub, expired: true }, 'GET /public/quotes/gone': new Fail(404, 'not_found') });
  const { unmount } = renderRoutes(routes, '/quote/old');
  expect(await screen.findByText(/no longer valid/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  unmount();
  renderRoutes(routes, '/quote/gone');
  expect(await screen.findByRole('heading', { name: 'This quote is not available any more' })).toBeVisible();
});
