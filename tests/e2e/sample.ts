import { expect, type Page } from '@playwright/test';

/** Signs in to the server holding the sample data. */
export async function signIn(page: Page) {
  const res = await page.request.post('/api/auth/sign-in/email', { headers: { origin: 'http://localhost:3101' }, data: { email: 'sam@example.com', password: 'sample password' } });
  expect(res.ok()).toBe(true);
}

/** Opens a page and waits until it has stopped loading. */
export async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.waitForLoadState('load');
}

export async function firstId(page: Page, resource: string, more = ''): Promise<string> {
  return (await (await page.request.get(`/api/v1/${resource}?limit=1${more}`)).json()).items[0].id;
}
