import { expect, type Locator, type Page, test } from '@playwright/test';

const HEADERS = { origin: 'http://localhost:3100' };
const details = (page: Page) => page.getByRole('region', { name: 'Details' });
const look = (page: Page, name: string) => page.screenshot({ path: `test-results/looks/${name}.png` });
const pick = async (page: Page, inside: Locator, field: string, name: string) => {
  await inside.getByRole('button', { name: field, exact: true }).click();
  await page.getByRole('combobox', { name: `Search ${field}` }).fill(name);
  await page.getByRole('option', { name: new RegExp(name) }).click();
};

test.describe.configure({ mode: 'serial' });
let part = '';
let order = '';

test('a part is put on the shelf, used on a work order, and then runs low', async ({ page, request }) => {
  const post = async (path: string, data: object) => (await request.post(`/api/v1${path}`, { headers: HEADERS, data })).json();
  await post('/locations', { name: 'Supply Closet' });
  await post('/vendors', { name: 'Filter Supplier' });
  const work = await post('/workorders', { title: 'Change the closet filter' });

  await page.goto('/parts');
  await page.getByRole('button', { name: 'New Part' }).click();
  const form = page.getByRole('form', { name: 'New Part' });
  await form.getByLabel('Name', { exact: true }).fill('Pleated filter');
  await form.getByRole('button', { name: 'Add Location' }).click();
  await pick(page, form, 'Location', 'Supply Closet');
  await form.getByLabel('Area').fill('Shelf 3');
  await form.getByLabel('Units in Stock').fill('6');
  await form.getByLabel('Minimum').fill('5');
  await form.getByLabel('Maximum').fill('12');
  await form.getByLabel('Unit Cost').fill('12.50');
  await pick(page, form, 'Vendors', 'Filter Supplier');
  await page.keyboard.press('Escape');
  await look(page, 'part-form');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(details(page).getByRole('heading', { name: 'Pleated filter' })).toBeVisible();
  await expect(details(page).getByRole('button', { name: 'Order', exact: true })).toHaveCount(0);
  part = new URL(page.url()).pathname;

  await page.goto(`/workorders/${work.id}`);
  const costs = page.getByRole('region', { name: 'Time & Cost Tracking' });
  await costs.getByRole('group', { name: 'Parts' }).getByRole('button', { name: 'Add Part' }).click();
  let dialog = page.getByRole('dialog', { name: 'Add Part' });
  await pick(page, dialog, 'Part', 'Pleated');
  await expect(dialog.getByRole('button', { name: 'Location: Supply Closet' })).toBeVisible();
  await dialog.getByLabel('Units Used').fill('2');
  await look(page, 'cost-part-dialog');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await costs.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'Add Time' }).click();
  dialog = page.getByRole('dialog', { name: 'Add Time' });
  await dialog.getByLabel('Time Spent').fill('1h 30m');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(costs.getByText('$25.00').first()).toBeVisible();
  await costs.scrollIntoViewIfNeeded();
  await look(page, 'costs');

  await page.goto(part);
  await expect(details(page).getByRole('row', { name: /Supply Closet.*Shelf 3.*4.*5.*12/ })).toBeVisible();
  await expect(details(page).getByText('Needs Restock').first()).toBeVisible();
  await look(page, 'part');
});

test('purchase orders are switched on, and a low part is ordered, approved and received in two deliveries', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Main' });
  await page.goto('/settings/features');
  await page.getByRole('switch', { name: 'Purchase Orders' }).click();
  await expect(nav.getByRole('link', { name: 'Purchase Orders' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Rule' })).toBeVisible();
  await look(page, 'features');

  await page.goto(part);
  await details(page).getByRole('button', { name: 'Order', exact: true }).click();
  const form = page.getByRole('form', { name: 'New Purchase Order' });
  const item = form.getByRole('group', { name: 'Item 1' });
  await expect(item.getByLabel('Quantity')).toHaveValue('8');
  await expect(item.getByLabel('Unit Cost')).toHaveValue('12.50');
  await expect(form.getByRole('button', { name: /^Vendor/ }).first()).toBeVisible();
  await form.getByLabel('Title').fill('Filters for spring');
  await form.getByRole('button', { name: 'Add Item' }).click();
  const second = form.getByRole('group', { name: 'Item 2' });
  await second.getByLabel('Description').fill('Filter frame');
  await second.getByLabel('Quantity').fill('1');
  await second.getByLabel('Unit Cost').fill('40');
  await form.getByLabel('Tax').fill('11.20');
  await expect(form.getByText('$151.20')).toBeVisible();
  await look(page, 'order-form');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(details(page).getByText(/Waiting for approval/)).toBeVisible();
  order = new URL(page.url()).pathname;
  await look(page, 'order-waiting');
  await details(page).getByRole('button', { name: 'Approve' }).click();
  await expect(details(page).getByText('Approved', { exact: true })).toBeVisible();

  const receive = async (filters: string, frames: string) => {
    await details(page).getByRole('button', { name: 'Receive Items' }).click();
    const dialog = page.getByRole('dialog', { name: 'Receive Items' });
    await expect(dialog.getByRole('button', { name: 'Location: Supply Closet' })).toBeVisible();
    await dialog.getByRole('group', { name: 'Pleated filter' }).getByLabel('Received').fill(filters);
    if (await dialog.getByRole('group', { name: 'Filter frame' }).count()) await dialog.getByRole('group', { name: 'Filter frame' }).getByLabel('Received').fill(frames);
    await look(page, 'order-receive');
    await dialog.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  await receive('5', '1');
  await expect(details(page).getByText('Partially Fulfilled')).toBeVisible();
  await expect(details(page).getByText('5 of 8')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Purchase Orders' }).getByRole('link', { name: /Filters for spring/ })).toContainText('Partially Fulfilled');
  await look(page, 'order-partly');
  await receive('3', '');
  await expect(details(page).getByText('Fulfilled', { exact: true })).toBeVisible();
  await details(page).getByRole('button', { name: 'Complete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Complete' }).click();
  await expect(details(page).getByText('Complete', { exact: true })).toBeVisible();

  await page.goto(part);
  await expect(details(page).getByRole('row', { name: /Supply Closet.*Shelf 3.*12.*5.*12/ })).toBeVisible();
  await details(page).getByRole('tab', { name: 'History' }).click();
  await expect(details(page).getByRole('link', { name: '#1' }).first()).toBeVisible();
  await look(page, 'part-history');
});

test('an order prints on paper without the app around it', async ({ page }) => {
  await page.goto(`${order}/print`);
  await expect(page.getByRole('heading', { name: 'Purchase Order #1' })).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'Filter frame' })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
  await look(page, 'order-print');
});
