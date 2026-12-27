import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const HEADERS = { origin: 'http://localhost:3100' };
// A white dot, one pixel wide.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');

test('someone asks on a phone, and staff turn it into work', async ({ page, request, browser }) => {
  await request.post('/api/v1/locations', { headers: HEADERS, data: { name: 'Prayer Room' } });
  await page.goto('/settings/portals/create');
  await page.getByLabel('Portal Name').fill('Ask for a repair');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('row', { name: /Ask for a repair/ })).toBeVisible();
  await page.getByRole('button', { name: 'QR Code' }).click();
  const code = page.getByRole('img', { name: /QR code/ });
  await expect.poll(() => code.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  const link = (await page.getByRole('dialog').getByText(/\/portal\//).textContent())!;

  const phone = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const form = await phone.newPage();
  await form.goto(link);
  await expect(form.getByRole('heading', { name: 'Ask for a repair' })).toBeVisible();
  expect(await form.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
  await form.getByLabel('Request Title').fill('Lamp flickers');
  await form.getByRole('button', { name: 'Location' }).click();
  await form.getByRole('option', { name: 'Prayer Room' }).click();
  await form.getByLabel('Pictures', { exact: true }).setInputFiles({ name: 'lamp.png', mimeType: 'image/png', buffer: PNG });
  await expect(form.getByRole('img', { name: 'lamp.png' })).toBeVisible();
  await form.getByLabel('Contact Information').fill('Ana, 555 0100');
  expect((await new AxeBuilder({ page: form }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  await form.screenshot({ path: 'test-results/portal-phone.png', fullPage: true });
  await form.getByRole('button', { name: 'Submit Request' }).click();
  await expect(form.getByRole('heading', { name: 'Your request was sent' })).toBeVisible();
  await phone.close();

  await page.goto('/requests');
  const details = page.getByRole('region', { name: 'Details' });
  await expect(details.getByRole('heading', { name: 'Lamp flickers' })).toBeVisible();
  await expect(details.getByText('Ana, 555 0100')).toBeVisible();
  await expect(details.getByText('Ask for a repair')).toBeVisible();
  await details.getByRole('button', { name: 'Create Work Order' }).click();
  const work = page.getByRole('form', { name: 'New Work Order' });
  await expect(work.getByRole('button', { name: 'Location: Prayer Room' })).toBeVisible();
  await work.getByRole('button', { name: 'Create' }).click();
  await expect(details.getByText('From Request')).toBeVisible();
  await page.goto('/requests');
  await expect(page.getByRole('button', { name: 'Approved (1)' })).toBeVisible();
});

test('repeating work comes back when it is done', async ({ page }) => {
  await page.goto('/workorders/create');
  const form = page.getByRole('form', { name: 'New Work Order' });
  await form.getByLabel('Title').fill('Change the filter');
  const due = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  await form.getByLabel('Due Date', { exact: true }).fill(due);
  await form.getByLabel('Recurrence', { exact: true }).click();
  await page.getByRole('option', { name: /Weekly/ }).click();
  await form.getByRole('button', { name: 'Create' }).click();
  const details = page.getByRole('region', { name: 'Details' });
  await expect(details.getByRole('heading', { name: 'Change the filter' })).toBeVisible();
  await details.getByRole('radio', { name: 'Done' }).click();
  await expect(page.getByText(/is next\./)).toBeVisible();
  await page.goto('/workorders');
  await expect(page.getByRole('region', { name: 'Work Orders' }).getByRole('link', { name: /Change the filter/ })).toHaveCount(1);
});
