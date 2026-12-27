import { expect, test } from '@playwright/test';
import { open, signIn } from './sample';

for (const [width, height] of [[1504, 868], [1280, 720]] as const) {
  test(`every page opens without trouble at ${width} by ${height}`, async ({ page }) => {
    const trouble: string[] = [];
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && trouble.push(`${page.url()}: ${m.text()}`));
    page.on('pageerror', (e) => trouble.push(`${page.url()}: ${e.message}`));
    await page.setViewportSize({ width, height });
    await signIn(page);
    await open(page, '/');
    const links = await page.getByRole('navigation', { name: 'Main' }).getByRole('link').evaluateAll((all) => all.map((a) => a.getAttribute('href')!));
    expect(links).toEqual(['/workorders', '/requests', '/quotes', '/messages', '/automations', '/assets', '/parts', '/purchaseorders', '/plans', '/tags', '/locations', '/users', '/vendors', '/customers', '/scan']);
    for (const path of [...links, '/workorders?view=table', '/workorders?view=calendar', '/workorders?view=workload', '/quotes?view=table', '/quotes/create', '/customers?view=table', '/customers/create', '/assets?view=table', '/locations?view=table', '/vendors?view=table', '/teams', '/procedures', '/procedures?view=table', '/workorderblueprints', '/workorderblueprints?view=table', '/messages/threads', '/support', '/settings/notifications', '/settings/general', '/settings/features', '/settings/customizations', '/parts?view=table', '/purchaseorders?view=table', '/parts/create', '/purchaseorders/create', '/meters', '/meters?view=table', '/meters/create', '/automations/create', '/plans?view=table', '/plans/create', '/settings/teammates/users', '/settings/teammates/teams', '/settings/teammates/roles', '/settings/teammates/rotations', '/settings/integrations/keys', '/settings/integrations/webhooks', '/settings/import', '/settings/portals', '/settings/portals/create', '/settings/emails', '/settings/profile']) {
      await open(page, path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.locator('main').getByText(/could not|went wrong|does not exist/i)).toHaveCount(0);
      // Nothing is cut off at the side.
      expect([path, await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)]).toEqual([path, 0]);
    }
    expect(trouble).toEqual([]);
  });
}
