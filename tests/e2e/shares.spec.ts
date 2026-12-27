import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { joinAs } from './people';

const HEADERS = { origin: 'http://localhost:3100' };
// A white dot, one pixel wide.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
const clean = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);

test('a contractor follows a link on a phone, answers and starts the work', async ({ page, request, browser }) => {
  const items = [{ id: 'a', type: 'checkbox', label: 'Power is off', required: true }, { id: 'b', type: 'text', label: 'What was found' }];
  const procedure = await (await request.post('/api/v1/procedures', { headers: HEADERS, data: { name: 'Light repair', items, publish: true } })).json();
  const wo = await (await request.post('/api/v1/workorders', { headers: HEADERS, data: { title: 'Repair the hall lights', description: 'Two of them stay dark.', procedureId: procedure.id, dueDate: '2030-01-15' } })).json();
  await page.goto(`/workorders/${wo.id}`);
  await page.getByRole('button', { name: 'Share Externally' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share Externally' });
  await dialog.getByRole('button', { name: 'Create Link' }).click();
  const link = await dialog.getByLabel('Link', { exact: true }).inputValue();
  await page.screenshot({ path: 'test-results/looks/share-dialog.png' });
  await clean(page);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('textbox', { name: 'Write a comment' }).fill('Never pay more than 200');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Never pay more than 200')).toBeVisible();

  const phone = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const guest = await phone.newPage();
  await guest.goto(link);
  await guest.getByLabel('Your Name').fill('Ana Builder');
  await clean(guest);
  await guest.getByRole('button', { name: 'Continue' }).click();
  await expect(guest.getByRole('heading', { name: 'Repair the hall lights' })).toBeVisible();
  await expect(guest.getByText('Power is off')).toBeVisible();
  await expect(guest.getByText(/Never pay/)).toHaveCount(0);
  expect(await guest.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
  await guest.getByRole('button', { name: 'Attach pictures or files' }).click();
  await guest.getByLabel('Comment files').setInputFiles({ name: 'lamp.png', mimeType: 'image/png', buffer: PNG });
  await expect(guest.getByText('lamp.png')).toBeVisible();
  await guest.getByRole('textbox', { name: 'Write a comment' }).fill('I need a longer ladder.');
  await guest.getByRole('button', { name: 'Send' }).click();
  const said = guest.getByRole('list', { name: 'Comments' });
  await expect(said).toContainText('I need a longer ladder.');
  await expect.poll(() => said.getByRole('img', { name: 'lamp.png' }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await guest.getByRole('radio', { name: 'In Progress' }).click();
  await expect(guest.getByRole('radio', { name: 'In Progress' })).toBeChecked();
  await clean(guest);
  await guest.screenshot({ path: 'test-results/looks/shared-phone.png' });
  await guest.setViewportSize({ width: 1280, height: 720 });
  await guest.screenshot({ path: 'test-results/looks/shared-desktop.png' });

  // Staff see it without doing anything, and the bell says who it was.
  await expect(page.getByRole('region', { name: 'Details' }).getByText('I need a longer ladder.')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'In Progress' })).toBeChecked();
  await page.getByRole('checkbox', { name: 'Also show this outside' }).check();
  await page.getByRole('textbox', { name: 'Write a comment' }).fill('There is one in the storage room.');
  await page.screenshot({ path: 'test-results/looks/shared-work-order.png' });
  await page.getByRole('button', { name: 'Send' }).click();
  await guest.reload();
  await expect(said).toContainText('There is one in the storage room.');

  await page.getByRole('button', { name: 'Shared Externally' }).click();
  await page.getByRole('button', { name: 'Stop Sharing' }).click();
  await expect(page.getByRole('button', { name: 'Create Link' })).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole('heading', { name: 'This work order is not shared any more' })).toBeVisible();
  await phone.close();
});

test('the bell tells people about their work, live, and opens it', async ({ page, request, browser }) => {
  const lee = await joinAs(browser, request, 'Lee Helper');
  await lee.page.goto('/support');
  await expect(lee.page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  const wo = await (await request.post('/api/v1/workorders', { headers: HEADERS, data: { title: 'Oil the side door', assigneeIds: [lee.id] } })).json();
  await request.post(`/api/v1/workorders/${wo.id}/comments`, { headers: HEADERS, data: { body: 'The oil is in the workshop.' } });
  await lee.page.getByRole('button', { name: 'Notifications, 2 unread' }).click();
  const list = lee.page.getByRole('list', { name: 'Notifications' });
  await expect(list.getByRole('button')).toHaveCount(2);
  await lee.page.screenshot({ path: 'test-results/looks/bell.png' });
  await clean(lee.page);
  await list.getByRole('button', { name: /assigned you/ }).click();
  await expect(lee.page.getByRole('heading', { name: 'Oil the side door' })).toBeVisible();
  // Opening the work means having seen all that was said about it.
  await expect(lee.page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  await lee.page.goto('/settings/notifications');
  await lee.page.getByRole('checkbox', { name: 'New messages, by email' }).click();
  await expect(lee.page.getByRole('checkbox', { name: 'New messages, by email' })).toBeChecked();
  await lee.page.reload();
  await expect(lee.page.getByRole('checkbox', { name: 'New messages, by email' })).toBeChecked();
  await lee.page.screenshot({ path: 'test-results/looks/notification-settings.png' });
  await lee.page.context().close();
});
