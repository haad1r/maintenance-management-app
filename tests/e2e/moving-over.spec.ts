import { expect, type Locator, type Page, test } from '@playwright/test';
import { open, signIn } from './sample';

// With the sample data, since planning needs people with work.
const look = (page: Page, name: string) => page.screenshot({ path: `test-results/looks/moving-${name}.png` });
const details = (page: Page) => page.getByRole('region', { name: 'Details' });
const pick = async (page: Page, inside: Locator, field: string, name: string) => {
  await inside.getByRole('button', { name: field, exact: true }).click();
  await page.getByRole('combobox', { name: `Search ${field}` }).fill(name);
  await page.getByRole('option', { name: new RegExp(name) }).click();
};

test.describe.configure({ mode: 'serial' });
test.beforeEach(({ page }) => signIn(page));

test('a customer approves a quote through its link, and the work is made and planned', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await open(page, '/customers');
  await look(page, 'customers');
  await page.getByRole('button', { name: 'New Customer' }).click();
  let form = page.getByRole('form', { name: 'New Customer' });
  await form.getByLabel('Name', { exact: true }).fill('Maple Street Bakery');
  await form.getByRole('checkbox', { name: 'Create a new location with the customer’s name' }).click();
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(details(page).getByRole('heading', { name: 'Maple Street Bakery' })).toBeVisible();

  await open(page, '/quotes');
  await page.getByRole('button', { name: 'New Quote' }).click();
  form = page.getByRole('form', { name: 'New Quote' });
  await form.getByLabel('Title').fill('New shop counter');
  await pick(page, form, 'Customer', 'Maple Street Bakery');
  const item = form.getByRole('group', { name: 'Item 1' });
  await item.getByLabel('Description').fill('Build the counter');
  await item.getByLabel('Hours').fill('2');
  await item.getByLabel('Price per Hour').fill('60');
  await look(page, 'quote-form');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(details(page).getByRole('heading', { name: 'New shop counter' })).toBeVisible();
  const quote = new URL(page.url()).pathname;
  await page.getByRole('button', { name: 'Send Quote' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Create Link Only' }).click();
  await expect(page.getByRole('button', { name: 'Mark as Approved' })).toBeVisible();
  await look(page, 'quote-sent');

  // The customer, in a browser of their own, without an account.
  const { token } = await (await page.request.get(`/api/v1${quote}`)).json();
  const theirs = await browser.newPage({ baseURL: 'http://localhost:3101' });
  await theirs.goto(`/quote/${token}`);
  await expect(theirs.getByRole('heading', { name: 'New shop counter' })).toBeVisible();
  await expect(theirs.getByText('$120.00').first()).toBeVisible();
  await look(theirs, 'quote-link');
  await theirs.getByRole('button', { name: 'Approve' }).click();
  const dialog = theirs.getByRole('dialog');
  await dialog.getByLabel('Your Name', { exact: true }).fill('Chris Baker');
  const pad = (await dialog.getByRole('img', { name: 'Draw here: Signature' }).boundingBox())!;
  await theirs.mouse.move(pad.x + 40, pad.y + 60);
  await theirs.mouse.down();
  await theirs.mouse.move(pad.x + 120, pad.y + 30, { steps: 4 });
  await theirs.mouse.move(pad.x + 200, pad.y + 70, { steps: 4 });
  await theirs.mouse.up();
  await dialog.getByRole('button', { name: 'Save Signature' }).click();
  await expect(dialog.getByRole('img', { name: 'Your signature' })).toBeVisible();
  await look(theirs, 'quote-signing');
  await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(theirs.getByText(/Approved by Chris Baker on/)).toBeVisible();
  await theirs.close();

  await open(page, quote);
  await expect(page.getByRole('img', { name: 'Signature of Chris Baker' })).toBeVisible();
  await look(page, 'quote-approved');
  await page.getByRole('button', { name: 'Create Work Order' }).click();
  form = page.getByRole('form', { name: 'New Work Order' });
  await expect(form.getByLabel('Title')).toHaveValue('New shop counter');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(details(page).getByRole('heading', { name: 'New shop counter' })).toBeVisible();
});

test('work without a day is given one, and a person', async ({ page }) => {
  await open(page, '/workorders?view=workload');
  await look(page, 'workload');
  // A week in which nobody has anything yet.
  await open(page, '/workorders?view=workload&on=2027-03-03');
  await page.getByRole('button', { name: 'Review' }).click();
  const waiting = page.getByRole('region', { name: 'Unscheduled Work Orders' });
  await waiting.getByRole('searchbox', { name: 'Search unscheduled work' }).fill('New shop counter');
  await waiting.getByRole('button', { name: 'Schedule New shop counter' }).click();
  const dialog = page.getByRole('dialog', { name: 'Schedule Work Order' });
  await dialog.getByLabel('Due Date').fill('2027-03-03');
  await pick(page, dialog, 'Assigned To', 'Casey Field');
  await page.keyboard.press('Escape');
  await look(page, 'workload-dialog');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  const day = page.getByRole('cell', { name: 'Casey Field, 03/03/2027' });
  await expect(day.getByRole('link', { name: /New shop counter/ })).toBeVisible();
  await expect(day.getByText('6h left')).toBeVisible();
  await expect(waiting.getByText('Nothing matches.')).toBeVisible();
  await look(page, 'workload-planned');
});

test('another program reads with a key that can only read', async ({ page, request }) => {
  await open(page, '/settings/integrations/keys');
  await page.getByRole('button', { name: 'New API Key' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Lobby screen');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  const shown = page.getByRole('dialog', { name: 'Copy your API key' });
  const key = (await shown.getByLabel('API key', { exact: true }).textContent())!;
  expect(key).toMatch(/^hic_/);
  await shown.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('table', { name: 'API keys' }).getByText('Lobby screen')).toBeVisible();
  await look(page, 'keys');
  const headers = { authorization: `Bearer ${key}` };
  const read = await request.get('/api/v1/customers', { headers });
  expect(read.status()).toBe(200);
  expect((await read.json()).items.map((c: { name: string }) => c.name)).toContain('Maple Street Bakery');
  expect((await request.post('/api/v1/locations', { headers, data: { name: 'Not allowed' } })).status()).toBe(403);
  expect((await request.get('/api/v1/customers')).status()).toBe(401);
});

test('a list from another system is checked and then brought over', async ({ page }) => {
  await open(page, '/settings/import');
  await page.getByRole('combobox', { name: 'List' }).click();
  await page.getByRole('option', { name: /Locations/ }).click();
  const file = 'Location ID,Location Name,Parent ID,Address\nL-2,Reading Nook,L-1,\nL-1,Old Mill House,,12 Example Lane\n';
  await page.getByLabel('CSV file').setInputFiles({ name: 'locations.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await expect(page.getByRole('table', { name: 'Columns' }).getByText('L-2 · L-1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Check File' }).click();
  await expect(page.getByText(/Ready to import: 2 new, 0 updated, 0 unchanged/)).toBeVisible();
  await look(page, 'import-checked');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText(/Imported: 2 new/)).toBeVisible();
  const { items } = await (await page.request.get('/api/v1/locations?q=Reading%20Nook')).json();
  expect(items).toHaveLength(1);
  // The same file again changes nothing.
  await page.getByRole('button', { name: 'Check File' }).click();
  await expect(page.getByText(/Ready to import: 0 new, 0 updated, 2 unchanged/)).toBeVisible();
});
