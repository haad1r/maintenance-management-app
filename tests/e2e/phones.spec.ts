import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { firstId, open, signIn } from './sample';

test.use({ viewport: { width: 375, height: 720 }, hasTouch: true, isMobile: true });

/** What sticks out to the side and cannot be reached by scrolling a part of the page. */
const sticksOut = (page: Page) => page.evaluate(() => {
  const wide = innerWidth;
  const scrolls = (el: Element | null): boolean => !!el && el !== document.documentElement && el !== document.body && (/auto|scroll|hidden|clip/.test(getComputedStyle(el).overflowX) || scrolls(el.parentElement));
  const found = [...document.querySelectorAll('body *')].filter((el) => {
    const { left, right, width, height } = el.getBoundingClientRect();
    return width > 1 && height > 1 && (right > wide + 1 || left < -1) && !scrolls(el.parentElement);
  }).slice(0, 3).map((el) => `${el.tagName} ${el.className.toString().slice(0, 80)} ${el.textContent?.slice(0, 30)}`);
  return document.documentElement.scrollWidth > wide + 1 || found.length ? [`page ${document.documentElement.scrollWidth}`, ...found] : [];
});
const problems = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);

test('every page fits a phone', async ({ page }) => {
  test.setTimeout(540_000);
  await signIn(page);
  const paths = ['/more', '/scan', '/support', '/workorders?view=table', '/workorders?view=calendar', '/workorders?view=workload', '/requests', '/messages', '/messages/threads', '/reporting/workorders', '/reporting/details', '/reporting/asset-health', '/reporting/activity', '/reporting/exports', '/reporting/dashboards', '/reporting/build', '/settings', '/settings/general', '/settings/features', '/settings/customizations', '/settings/notifications', '/settings/profile', '/settings/emails', '/settings/portals', '/settings/portals/create', '/settings/import', '/settings/integrations/keys', '/settings/integrations/webhooks', '/settings/teammates/roles', '/settings/teammates/roles/create', '/settings/teammates/rotations'];
  for (const [path, resource] of [['/workorders', 'workorders'], ['/quotes', 'quotes'], ['/assets', 'assets'], ['/locations', 'locations'], ['/tags', 'categories'], ['/vendors', 'vendors'], ['/teams', 'teams'], ['/users', 'people'], ['/procedures', 'procedures'], ['/workorderblueprints', 'templates'], ['/parts', 'parts'], ['/purchaseorders', 'purchaseorders'], ['/meters', 'meters'], ['/automations', 'automations'], ['/plans', 'plans'], ['/customers', 'customers']] as const) {
    const id = await firstId(page, resource);
    paths.push(path, `${path}/${id}`, `${path}/${id}/edit`);
    if (path !== '/users') paths.push(`${path}/create`);
  }
  paths.push(`/requests/${await firstId(page, 'requests')}`, `/messages/${await firstId(page, 'conversations')}`, `/reporting/dashboards/${await firstId(page, 'dashboards')}`);
  let errors: string[] = [];
  page.on('console', (m) => void (m.type() === 'error' && errors.push(m.text().slice(0, 200))));
  page.on('pageerror', (e) => void errors.push(String(e).slice(0, 200)));
  const found: Record<string, string[]> = {};
  for (const path of paths) {
    errors = [];
    try {
      await open(page, path);
      await expect(page.getByRole('heading').first()).toBeVisible({ timeout: 4000 });
    } catch {
      errors.push('did not open properly');
    }
    found[path] = [...(await sticksOut(page)), ...(await problems(page)), ...errors];
    const name = path.slice(1).replace(/[0-9a-f-]{36}/, 'one').replace(/\W+/g, '-');
    await page.screenshot({ path: `test-results/phone/${name}.png` });
  }
  expect(Object.entries(found).filter(([, list]) => list.length)).toEqual([]);
});

test('work is found, opened and left again with a thumb', async ({ page }) => {
  await signIn(page);
  await open(page, '/support');
  const bar = page.getByRole('navigation', { name: 'Main' });
  const back = page.locator('a[href="/workorders"]').filter({ hasText: /^Work Orders$/ });
  await bar.getByRole('link', { name: 'Work Orders' }).tap();
  await expect(page.getByRole('region', { name: 'Details' })).toBeHidden();
  await page.locator('a[href^="/workorders/"]').first().tap();
  await expect(back).toBeVisible();
  await back.tap();
  await expect(back).toBeHidden();
  await bar.getByRole('link', { name: /More/ }).tap();
  await page.getByRole('navigation', { name: 'All sections' }).getByRole('link', { name: 'Scan' }).tap();
  await page.getByLabel('Or type the code').fill('nothing here');
  await page.getByRole('button', { name: 'Use Code' }).tap();
  await expect(page.getByRole('alert').filter({ hasText: 'nothing here' })).toBeVisible();
});

test('the app can be put on the home screen', async ({ page, request }) => {
  await page.goto('/signin');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = await (await request.get(href!)).json();
  expect(manifest).toMatchObject({ display: 'standalone', start_url: expect.any(String) });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).headers()['content-type']).toContain('image/');
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()))).toBe(true);
});
