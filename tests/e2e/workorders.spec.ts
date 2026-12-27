import { expect, type Page, test } from '@playwright/test';
import { joinAs } from './people';

const details = (page: Page) => page.getByRole('region', { name: 'Details' });
const list = (page: Page) => page.getByRole('region', { name: 'Work Orders' });
const HEADERS = { origin: 'http://localhost:3100' };
const pick = async (page: Page, field: string, name: string) => {
  await page.getByRole('form').getByRole('button', { name: field, exact: true }).click();
  await page.getByRole('combobox', { name: `Search ${field}` }).fill(name);
  await page.getByRole('option', { name: new RegExp(name) }).click();
  await page.keyboard.press('Escape');
};

test.describe.configure({ mode: 'serial' });
let url = '';

test('a work order is created from an asset with every field', async ({ page, request }) => {
  const post = async (path: string, data: object) => (await request.post(`/api/v1${path}`, { headers: HEADERS, data })).json();
  const lobby = await post('/locations', { name: 'Lobby' });
  const asset = await post('/assets', { name: 'Passenger Elevator', locationId: lobby.id });
  await post('/categories', { name: 'Inspection' });
  await post('/vendors', { name: 'Northside Elevator' });
  await page.goto(`/assets/${asset.id}`);
  await page.getByRole('button', { name: 'Use in New Work Order' }).click();
  const form = page.getByRole('form', { name: 'New Work Order' });
  await expect(form.getByRole('button', { name: 'Asset: Passenger Elevator' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Location: Lobby' })).toBeVisible();
  await form.getByLabel('Title').fill('Elevator door sticking');
  await form.getByLabel('Description').fill('Second floor door\nsticks halfway.');
  await pick(page, 'Assigned To', 'Sam Sample');
  await form.getByLabel('Estimated Time').fill('1h 30m');
  await form.getByLabel('Due Date', { exact: true }).fill('2020-01-31');
  await form.getByLabel('Due Date time').fill('15:30');
  await form.getByLabel('Start Date', { exact: true }).fill('2020-01-30');
  await form.getByLabel('Work Type').click();
  await page.getByRole('option', { name: 'Preventive' }).click();
  await form.getByRole('radio', { name: 'High' }).click();
  await form.getByLabel('Files').setInputFiles({ name: 'manual.txt', mimeType: 'text/plain', buffer: Buffer.from('Open gently.') });
  await expect(form.getByText('manual.txt')).toBeVisible();
  await pick(page, 'Categories', 'Inspection');
  await pick(page, 'Vendors', 'Northside');
  await form.getByRole('button', { name: 'Create' }).click();
  await expect(details(page).getByRole('heading', { name: 'Elevator door sticking' })).toBeVisible();
  for (const text of ['Due by 01/31/2020, 3:30 PM', '1h 30m', 'Preventive', 'Passenger Elevator', 'Lobby', 'manual.txt', 'Inspection', 'Northside Elevator', 'sticks halfway.']) {
    await expect(details(page).getByText(text).first()).toBeVisible();
  }
  await expect(list(page).getByRole('link', { name: /Elevator door sticking/ })).toContainText('Overdue');
  url = page.url();
});

test('its status changes from the list and the details, and both are in the feed', async ({ page }) => {
  await page.goto(url);
  await page.getByRole('button', { name: /^Status of Elevator door sticking/ }).click();
  await page.getByRole('menuitem', { name: 'On Hold' }).click();
  await expect(details(page).getByText('changed the status from Open to On Hold')).toBeVisible();
  await details(page).getByRole('radio', { name: 'In Progress' }).click();
  await expect(details(page).getByText('changed the status from On Hold to In Progress')).toBeVisible();
  await details(page).getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('form').getByRole('radio', { name: 'Low' }).click();
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(details(page).getByText('changed the priority from High to Low')).toBeVisible();
});

test('a second person’s comment arrives by itself, raises the badge, and opening clears it', async ({ page, browser, request }) => {
  const pat = await joinAs(browser, request, 'Pat Example');
  const other = await (await request.post('/api/v1/workorders', { headers: HEADERS, data: { title: 'Another job' } })).json();
  await page.goto(`/workorders/${other.id}`);
  await expect(page.getByRole('img', { name: /unread/ })).toHaveCount(0);
  await pat.page.goto(url);
  await pat.page.getByRole('textbox', { name: 'Write a comment' }).fill('The part is ordered.');
  await pat.page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('img', { name: '1 unread' })).toBeVisible();
  await list(page).getByRole('link', { name: /Elevator door sticking/ }).click();
  await expect(details(page).getByText('The part is ordered.')).toBeVisible();
  await expect(page.getByRole('img', { name: /unread/ })).toHaveCount(0);
  await pat.page.getByRole('textbox', { name: 'Write a comment' }).fill('Arriving Friday.');
  await pat.page.getByRole('button', { name: 'Send' }).click();
  await expect(details(page).getByText('Arriving Friday.')).toBeVisible();
  await pat.page.context().close();
});

test('someone with limited access cannot open work that is not theirs', async ({ browser, request }) => {
  const lee = await joinAs(browser, request, 'Lee Limited', { limited: true });
  await lee.page.goto(url);
  await expect(lee.page.getByText(/This work order is not available/)).toBeVisible();
  await expect(lee.page.getByText('Elevator door sticking')).toHaveCount(0);
  await lee.page.context().close();
});

test('finished work moves to the Done tab', async ({ page }) => {
  await page.goto(url);
  await details(page).getByRole('radio', { name: 'Done' }).click();
  await expect(list(page).getByRole('link', { name: /Elevator door sticking/ })).toHaveCount(0);
  await list(page).getByRole('tab', { name: 'Done' }).click();
  await expect(list(page).getByRole('link', { name: /Elevator door sticking/ })).toContainText('Completed by Sam Sample');
});

test('the calendar and the table show the same work, and dragging and bulk changes are saved', async ({ page, request }) => {
  const post = async (path: string, data: object) => (await request.post(`/api/v1${path}`, { headers: HEADERS, data })).json();
  for (const n of [1, 2, 3]) await post('/workorders', { title: `Ceiling fan ${n}`, dueDate: '2026-12-31', dueTime: '15:30' });
  await page.goto('/workorders?view=calendar&on=2026-12-01&q=ceiling');
  const from = page.getByRole('gridcell', { name: '12/31/2026' });
  await expect(from.getByRole('link')).toHaveCount(3);
  await from.getByRole('link', { name: /Ceiling fan 2/ }).dragTo(page.getByRole('gridcell', { name: '12/18/2026' }));
  await expect(page.getByRole('gridcell', { name: '12/18/2026' }).getByRole('link', { name: /Ceiling fan 2/ })).toBeVisible();
  await page.getByRole('link', { name: /Ceiling fan 2/ }).click();
  await expect(details(page).getByText('Due by 12/18/2026, 3:30 PM')).toBeVisible();
  await page.getByRole('button', { name: 'Close details' }).click();

  await page.getByRole('button', { name: 'Calendar View' }).click();
  await page.getByRole('menuitem', { name: 'Table View' }).click();
  await expect(page.getByRole('row', { name: /Ceiling fan/ })).toHaveCount(3);
  await page.getByRole('checkbox', { name: 'Select all work orders on this page' }).check();
  await page.getByRole('button', { name: 'Change Status' }).click();
  await page.getByRole('menuitem', { name: 'Done' }).click();
  await expect(page.getByText('3 work orders updated')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Status of Ceiling fan \d: Done/ })).toHaveCount(3);
});
