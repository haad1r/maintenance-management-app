import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { open, signIn } from './sample';

// With the sample data, since reports need months of work.
const look = (page: Page, name: string) => page.screenshot({ path: `test-results/looks/report-${name}.png` });

test.describe.configure({ mode: 'serial' });
test.beforeEach(({ page }) => signIn(page));

test('reports show months of work, and details behind each', async ({ page }) => {
  await open(page, '/reporting/workorders?range=last_3_months');
  await expect(page.getByRole('img', { name: 'Created vs. Completed, by week' })).toBeVisible();
  await look(page, 'work-orders');
  await page.getByRole('link', { name: 'Costs' }).click();
  await expect(page.getByRole('heading', { name: 'Reporting Details' })).toBeVisible();
  await page.getByRole('radio', { name: 'Asset', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Costs by Asset' }).getByRole('link', { name: 'Rooftop Unit 2' })).toBeVisible();
  await look(page, 'details');
});

test('asset health and recent activity', async ({ page }) => {
  await open(page, '/reporting/asset-health?range=last_3_months');
  await expect(page.getByRole('region', { name: 'Most Problematic Assets' }).getByRole('row').nth(1)).toContainText(/Dishwasher|Elevator/);
  await look(page, 'asset-health');
  await page.getByRole('heading', { name: 'Failures and Repairs' }).scrollIntoViewIfNeeded();
  await look(page, 'asset-health-below');
  await open(page, '/reporting/activity');
  await page.getByRole('switch', { name: 'Show All Updates' }).click();
  await expect(page.getByText('Completed the work order.').first()).toBeVisible();
  await look(page, 'activity');
});

test('a list is looked at, downloaded and printed', async ({ page }) => {
  await open(page, '/reporting/exports?range=last_3_months');
  await look(page, 'exports');
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('dialog').getByText(/The first 20 of/)).toBeVisible();
  await look(page, 'export-preview');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export', exact: true }).click()]);
  expect(file.suggestedFilename()).toMatch(/^Work Order List \d{4}-\d\d-\d\d\.csv$/);
  const text = await readFile(await file.path(), 'utf8');
  expect(text.startsWith('\uFEFFID,Title,Status')).toBe(true);
  expect(text).toContain('Elevator stops between floors');
  await page.getByRole('radio', { name: 'Print or PDF' }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Print or Save as PDF' })).toBeEnabled();
  await look(page, 'export-print');
  await page.goto('/reporting/exports/print?kind=part_moves&range=last_3_months');
  await expect(page.getByText('Used', { exact: true }).first()).toBeVisible();
  await look(page, 'export-print-blocks');
  await page.goto('/reporting/exports/print?kind=meter_readings&range=last_3_months');
  await expect(page.getByRole('cell', { name: 'Cooler Temperature' }).first()).toBeVisible();
  await look(page, 'export-print-table');
  // On paper nothing is left to scroll to.
  await page.emulateMedia({ media: 'print' });
  expect(await page.getByRole('region', { name: 'Meter Readings' }).evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
});

test('a report is built and put on a dashboard', async ({ page }) => {
  await open(page, '/reporting/dashboards');
  await look(page, 'dashboards');
  await page.getByRole('link', { name: 'Building at a Glance' }).click();
  await expect(page.getByRole('list', { name: 'Costs by asset' })).toBeVisible();
  await look(page, 'dashboard');
  await page.getByRole('button', { name: 'Build Report' }).click();
  const choices = page.getByRole('region', { name: 'Choices' });
  for (const name of ['Created', 'Completed']) await choices.getByRole('checkbox', { name, exact: true }).click();
  await choices.getByRole('checkbox', { name: 'Reactive' }).click();
  await page.getByRole('combobox', { name: 'Grouped by' }).click();
  await page.getByRole('option', { name: 'Location' }).click();
  await expect(page.getByRole('list', { name: 'Reactive by Location' })).toBeVisible();
  await look(page, 'builder');
  await page.getByRole('button', { name: 'Add to Dashboard' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Building at a Glance' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Reactive by Location/ })).toBeVisible();
});
