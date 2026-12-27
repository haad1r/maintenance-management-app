import { expect, type Locator, type Page, test } from '@playwright/test';

const HEADERS = { origin: 'http://localhost:3100' };
const details = (page: Page) => page.getByRole('region', { name: 'Details' });
const look = (page: Page, name: string) => page.screenshot({ path: `test-results/looks/${name}.png` });
const pick = async (page: Page, inside: Locator, field: string, name: string) => {
  await inside.getByRole('button', { name: field, exact: true }).click();
  await page.getByRole('combobox', { name: `Search ${field}` }).fill(name);
  await page.getByRole('option', { name: new RegExp(name) }).click();
};
const post = async (page: Page, path: string, data: object) => (await page.request.post(`/api/v1${path}`, { headers: HEADERS, data })).json();

test.describe.configure({ mode: 'serial' });

test('a reading over the limit makes a work order', async ({ page }) => {
  await post(page, '/assets', { name: 'Chiller' });
  await page.goto('/meters');
  await page.getByRole('button', { name: 'New Meter' }).first().click();
  const form = page.getByRole('form', { name: 'New Meter' });
  await form.getByLabel('Name', { exact: true }).fill('Chiller Temperature');
  await form.getByLabel('Measurement Unit').fill('°F');
  await pick(page, form, 'Asset', 'Chiller');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(details(page).getByRole('heading', { name: 'Chiller Temperature' })).toBeVisible();
  const meter = new URL(page.url()).pathname;

  await page.goto('/automations/create');
  await page.getByLabel('Name', { exact: true }).fill('Chiller is too warm');
  const trigger = page.getByRole('group', { name: 'Trigger 1' });
  await pick(page, trigger, 'Meter', 'Chiller Temperature');
  await trigger.getByLabel('Limit (°F)').fill('50');
  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByRole('menuitem', { name: 'Create Work Order' }).click();
  await page.getByRole('group', { name: 'Action 1' }).getByLabel('Title').fill('Look at the chiller');
  await look(page, 'automation-editor');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(details(page).getByRole('heading', { name: 'Chiller is too warm' })).toBeVisible();

  await page.goto(meter);
  for (const value of ['48', '53']) {
    await details(page).getByRole('button', { name: 'Add Reading' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Reading (°F)').fill(value);
    await look(page, 'reading-dialog');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
  }
  await look(page, 'meter-detail');
  await page.goto('/automations?filter=[]');
  await page.getByRole('link', { name: /Chiller is too warm/ }).click();
  await expect(details(page).getByText(/after Chiller Temperature read 53/)).toBeVisible();
  await look(page, 'automation-detail');
  await details(page).getByRole('link', { name: /^#\d+$/ }).click();
  await expect(details(page).getByRole('heading', { name: 'Look at the chiller' })).toBeVisible();
  await expect(details(page).getByRole('link', { name: 'Chiller is too warm' })).toBeVisible();
});

test('a maintenance plan makes one work order for what falls on the same day', async ({ page }) => {
  await post(page, '/assets', { name: 'Air Handler' });
  for (const [name, label] of [['Monthly Look', 'Filter is clean'], ['Quarterly Service', 'Belt is tight']] as const) {
    await post(page, '/procedures', { name, publish: true, items: [{ id: 'q', type: 'checkbox', label }] });
  }
  // The third month comes round within two weeks.
  const start = new Date(Date.now() - 80 * 86_400_000).toISOString().slice(0, 10);
  await page.goto('/plans');
  await page.getByRole('button', { name: 'New Maintenance Plan' }).first().click();
  const form = page.getByRole('form', { name: 'New Maintenance Plan' });
  await form.getByLabel('Name', { exact: true }).fill('Air handler care');
  await pick(page, form.getByRole('group', { name: 'Asset 1' }), 'Asset', 'Air Handler');
  const [monthly, quarterly] = [form.getByRole('group', { name: 'Tasks 1' }), form.getByRole('group', { name: 'Tasks 2' })];
  await monthly.getByLabel('Title').fill('Monthly');
  await pick(page, monthly, 'Procedure', 'Monthly Look');
  await form.getByRole('button', { name: 'Add Tasks' }).click();
  await quarterly.getByLabel('Title').fill('Quarterly');
  await quarterly.getByLabel('Every', { exact: true }).fill('3');
  await pick(page, quarterly, 'Procedure', 'Quarterly Service');
  await look(page, 'plan-form');
  await form.getByLabel('Start Date').fill(start);
  await expect(form.getByRole('region', { name: 'Next Dates' }).getByRole('listitem').first()).toContainText('Monthly, Quarterly');
  await look(page, 'plan-form-dates');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(details(page).getByRole('heading', { name: 'Air handler care' })).toBeVisible();
  await look(page, 'plan-detail');
  await details(page).getByRole('link', { name: /Air handler care: Monthly, Quarterly/ }).click();
  await expect(details(page).getByRole('checkbox', { name: 'Belt is tight' })).toBeVisible();
  await details(page).getByRole('checkbox', { name: 'Filter is clean' }).click();
  await expect(details(page).getByRole('link', { name: 'Air handler care', exact: true })).toBeVisible();
  await look(page, 'plan-work');
});
