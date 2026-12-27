import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { firstId, open, signIn } from './sample';

async function problems(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.failureSummary?.split('\n')[1]?.trim()}`).join(' | ')}`);
}

const withStatus = (status: string) => `&filter=${encodeURIComponent(JSON.stringify([{ field: 'status', op: 'in', values: [status] }]))}`;

test('signed-out pages have no serious accessibility problems', async ({ page }) => {
  const found: Record<string, string[]> = {};
  for (const path of ['/signin', '/forgot-password', '/set-password?token=none', '/invite/none']) {
    await page.goto(path);
    await expect(page.getByRole('heading').first()).toBeVisible();
    found[path] = await problems(page);
  }
  expect(Object.entries(found).filter(([, list]) => list.length)).toEqual([]);
});

test('signed-in pages have no serious accessibility problems', async ({ page }) => {
  test.setTimeout(480_000);
  await signIn(page);
  const paths = ['/workorders', '/workorders?view=table', '/workorders?view=calendar', '/workorders?view=workload', '/settings/teammates/rotations', '/settings/integrations/keys', '/settings/integrations/webhooks', '/settings/import', '/quotes?view=table', '/customers?view=table', '/support', '/settings/general', '/settings/teammates/roles', '/settings/teammates/roles/create', '/settings/emails', '/settings/profile', '/settings/portals', '/settings/portals/create', '/settings/notifications', '/settings/features', '/parts?view=table', '/purchaseorders?view=table', '/meters?view=table', '/automations?view=table', '/plans?view=table', '/requests', '/messages', '/messages/threads', '/reporting/workorders', '/reporting/details', '/reporting/details?report=cost&by=asset', '/reporting/asset-health?range=last_3_months', '/reporting/activity', '/reporting/exports', '/reporting/dashboards', '/reporting/build', '/reporting/build?by=team'];
  paths.push(`/reporting/dashboards/${await firstId(page, 'dashboards')}`);
  for (const status of ['pending', 'approved', 'declined']) paths.push(`/requests/${await firstId(page, 'requests', `&filter=${encodeURIComponent(JSON.stringify([{ field: 'status', op: 'in', values: [status] }]))}`)}`);
  for (const [path, resource] of [['/workorders', 'workorders'], ['/assets', 'assets'], ['/locations', 'locations'], ['/tags', 'categories'], ['/vendors', 'vendors'], ['/teams', 'teams'], ['/users', 'people'], ['/procedures', 'procedures'], ['/workorderblueprints', 'templates'], ['/parts', 'parts'], ['/purchaseorders', 'purchaseorders'], ['/meters', 'meters'], ['/automations', 'automations'], ['/plans', 'plans'], ['/customers', 'customers']] as const) {
    const id = await firstId(page, resource);
    paths.push(path, `${path}/${id}`, `${path}/${id}/edit`);
    if (path !== '/users') paths.push(`${path}/create`);
  }
  // Each status has its own colours.
  for (const status of ['open', 'on_hold', 'in_progress', 'done']) {
    const filter = encodeURIComponent(JSON.stringify([{ field: 'status', op: 'in', values: [status] }]));
    paths.push(`/workorders/${await firstId(page, 'workorders', `&filter=${filter}`)}`);
  }
  for (const status of ['requested', 'approved', 'rejected', 'partially_fulfilled', 'complete']) paths.push(`/purchaseorders/${await firstId(page, 'purchaseorders', `&filter=${encodeURIComponent(JSON.stringify([{ field: 'status', op: 'in', values: [status] }]))}`)}`);
  paths.push('/quotes', '/quotes/create');
  for (const status of ['draft', 'sent', 'approved']) paths.push(`/quotes/${await firstId(page, 'quotes', withStatus(status))}`);
  paths.push(`/quotes/${await firstId(page, 'quotes', withStatus('draft'))}/edit`);
  const found: Record<string, string[]> = {};
  for (const path of paths) {
    await open(page, path);
    await expect(page.getByRole('heading').first()).toBeVisible();
    found[path] = await problems(page);
  }
  expect(Object.entries(found).filter(([, list]) => list.length)).toEqual([]);
});

test('a printed list has no serious accessibility problems', async ({ page }) => {
  await signIn(page);
  for (const kind of ['assets', 'part_moves']) {
    await page.goto(`/reporting/exports/print?kind=${kind}&range=last_3_months`);
    await expect(page.getByRole('button', { name: 'Print or Save as PDF' })).toBeEnabled();
    expect(await problems(page)).toEqual([]);
  }
});

test('a printed order has no serious accessibility problems', async ({ page }) => {
  await signIn(page);
  await page.goto(`/purchaseorders/${await firstId(page, 'purchaseorders')}/print`);
  await expect(page.getByRole('heading', { name: /Purchase Order #/ })).toBeVisible();
  expect(await problems(page)).toEqual([]);
});

test('a quote on paper and behind its link has no serious accessibility problems', async ({ page }) => {
  await signIn(page);
  const id = await firstId(page, 'quotes', withStatus('sent'));
  await page.goto(`/quotes/${id}/print`);
  await expect(page.getByRole('heading', { name: /Quote #/ })).toBeVisible();
  expect(await problems(page)).toEqual([]);
  const { token } = await (await page.request.get(`/api/v1/quotes/${id}`)).json();
  await page.goto(`/quote/${token}`);
  await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible();
  expect(await problems(page)).toEqual([]);
});

test('menus, dialogs and pickers have no serious accessibility problems', async ({ page }) => {
  await signIn(page);
  await open(page, '/users');
  await page.getByRole('button', { name: 'Invite Users' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Teams/ }).click();
  await expect(page.getByRole('option').first()).toBeVisible();
  expect(await problems(page)).toEqual([]);
  await open(page, '/workorders');
  await page.getByRole('button', { name: 'Sort by' }).or(page.getByText('Sort By:').locator('..').getByRole('button')).first().click();
  await expect(page.getByRole('menu')).toBeVisible();
  expect(await problems(page)).toEqual([]);
});
