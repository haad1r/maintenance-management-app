import { expect, type Page, test } from '@playwright/test';
import { inviteLink, joinAs } from './people';

const details = (page: Page) => page.getByRole('region', { name: 'Details' });
const HEADERS = { origin: 'http://localhost:3100' };
test.describe.configure({ mode: 'serial' });

test('someone invited chooses a password and can sign in', async ({ page, browser }) => {
  await page.goto('/users');
  await page.getByRole('button', { name: 'Invite Users' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite Users' });
  await dialog.getByLabel('Email addresses').fill('robin.reed@example.com');
  await dialog.getByRole('combobox', { name: 'Role' }).click();
  await page.getByRole('option', { name: 'Full User' }).click();
  await dialog.getByRole('button', { name: 'Invite' }).click();
  const row = page.getByRole('row', { name: /robin.reed@example.com/ });
  await expect(row).toContainText('Didn’t join yet');
  await page.goto('/settings/emails');
  await expect(page.getByRole('row', { name: /robin.reed@example.com/ })).toContainText('You are invited to');
  await expect(page.locator('main')).not.toContainText('/invite/');

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const robin = await context.newPage();
  await robin.goto(await inviteLink('robin.reed@example.com'));
  await robin.getByLabel('Your name').fill('Robin Reed');
  await robin.getByLabel('Choose a password').fill('correct horse battery');
  await robin.getByRole('button', { name: 'Join' }).click();
  await expect(robin.getByRole('heading', { name: 'Work Orders' })).toBeVisible();

  // A Full User manages their own profile, not the organization.
  await robin.getByRole('link', { name: 'Settings' }).click();
  await expect(robin.getByRole('heading', { name: 'My Profile' })).toBeVisible();
  for (const tab of ['General', 'Manage Teammates', 'Email Log']) await expect(robin.getByRole('link', { name: tab })).toHaveCount(0);
  for (const path of ['/settings/general', '/settings/teammates/roles', '/settings/emails']) {
    await robin.goto(path);
    await expect(robin.getByText('You do not have access to this page.')).toBeVisible();
  }
  await context.close();
  await page.goto('/users');
  await expect(page.getByRole('row', { name: /Robin Reed/ })).toContainText('Full User');
});

test('a custom role takes a permission away, at once', async ({ page, browser, request }) => {
  const casey = await joinAs(browser, request, 'Casey Custom');
  const asset = await (await request.post('/api/v1/assets', { headers: HEADERS, data: { name: 'Ice machine' } })).json();
  await casey.page.goto(`/assets/${asset.id}`);
  await casey.page.getByRole('button', { name: 'More actions' }).click();
  await expect(casey.page.getByRole('menuitem', { name: 'Delete' })).toBeVisible();

  await page.goto('/settings/teammates/roles');
  await page.getByRole('button', { name: 'New Role' }).click();
  const form = page.getByRole('form', { name: 'New Role' });
  await form.getByLabel('Name', { exact: true }).fill('Caretaker');
  await form.getByRole('checkbox', { name: 'Assets: Delete any' }).uncheck();
  await form.getByRole('checkbox', { name: 'Assets: Delete own' }).uncheck();
  await form.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('row', { name: /Caretaker/ })).toBeVisible();

  await page.goto(`/settings/teammates/users/${casey.id}/edit`);
  await page.getByRole('form').getByRole('combobox', { name: 'Role' }).click();
  await page.getByRole('option', { name: 'Caretaker' }).click();
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(details(page).getByRole('definition').filter({ hasText: 'Caretaker' })).toBeVisible();

  await casey.page.keyboard.press('Escape');
  await expect(details(casey.page).getByRole('button', { name: 'Edit' })).toBeVisible();
  await expect(async () => {
    const more = casey.page.getByRole('button', { name: 'More actions' });
    if (await more.count()) {
      await more.click();
      await expect(casey.page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0, { timeout: 200 });
    }
  }).toPass({ timeout: 8000 });
  await casey.page.context().close();

  await page.goto('/settings/teammates/roles');
  await page.getByRole('link', { name: 'Caretaker' }).click();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog.getByText(/People still have this role/)).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Give its people this role' }).click();
  await page.getByRole('option', { name: 'Full User' }).click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('row', { name: /Caretaker/ })).toHaveCount(0);
});

test('the last Administrator cannot be demoted', async ({ page, request }) => {
  const { user } = await (await request.get('/api/v1/me')).json();
  await page.goto(`/users/${user.id}/edit`);
  await page.getByRole('form').getByRole('combobox', { name: 'Role' }).click();
  await page.getByRole('option', { name: 'Full User' }).click();
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByText('There must always be at least one active Administrator.')).toBeVisible();
});

test('a team is made, and someone deactivated can no longer sign in', async ({ page, browser, request }) => {
  const drew = await joinAs(browser, request, 'Drew Day');
  await page.goto('/teams');
  await page.getByRole('button', { name: 'Create Team' }).click();
  const form = page.getByRole('form', { name: 'New Team' });
  await form.getByLabel('Name', { exact: true }).fill('Grounds');
  await form.getByRole('button', { name: /^Members/ }).click();
  await page.getByRole('combobox', { name: 'Search Members' }).fill('Drew');
  await page.getByRole('option', { name: /Drew Day/ }).click();
  await page.keyboard.press('Escape');
  await form.getByRole('checkbox', { name: 'Drew Day is a team administrator' }).check();
  await form.getByRole('button', { name: 'Create' }).click();
  await expect(details(page).getByRole('heading', { name: 'Grounds' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Grounds/ })).toContainText('2 Members');

  await page.goto('/users');
  const row = page.getByRole('row', { name: /Drew Day/ });
  await expect(row).toContainText('Grounds');
  await row.getByRole('button', { name: 'Actions for Drew Day' }).click();
  await page.getByRole('menuitem', { name: 'Deactivate' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
  await expect(row).toHaveCount(0);
  await drew.page.goto('/workorders');
  await drew.page.getByLabel('Email').fill('drew.day@example.com');
  await drew.page.getByLabel('Password', { exact: true }).fill('correct horse battery');
  await drew.page.getByRole('button', { name: 'Sign In' }).click();
  await expect(drew.page.getByRole('alert')).toContainText('Your access has been turned off');
  await drew.page.goto('/workorders');
  await expect(drew.page).toHaveURL(/\/signin/);
  await drew.page.context().close();
});

test('the organization and one’s own profile can be changed', async ({ page }) => {
  await page.goto('/settings/general');
  await page.getByRole('button', { name: 'Edit Profile' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Address').fill('12 Sample Road');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('12 Sample Road')).toBeVisible();
  await page.getByRole('combobox', { name: 'Date Format' }).click();
  await page.getByRole('option', { name: /YYYY-MM-DD/ }).click();
  // It shows what the server saved, not what was chosen.
  await expect(page.getByRole('combobox', { name: 'Date Format' })).toContainText('YYYY-MM-DD');
  await page.goto('/settings/general');
  await expect(page.getByRole('combobox', { name: 'Date Format' })).toContainText('YYYY-MM-DD');
  await page.getByRole('combobox', { name: 'Date Format' }).click();
  await page.getByRole('option', { name: /MM\/DD\/YYYY/ }).click();
  await expect(page.getByRole('combobox', { name: 'Date Format' })).toContainText('MM/DD/YYYY');

  await page.getByRole('link', { name: 'My Profile' }).click();
  await page.getByLabel('Full name').fill('Sam Sample-Smith');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Settings' })).toContainText('Sam Sample-Smith');
  await page.getByLabel('Full name').fill('Sam Sample');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'This device' })).toBeVisible();
  await page.getByLabel('Current password').fill('not the password');
  await page.getByLabel('New password').fill('another long password');
  await page.getByRole('button', { name: 'Change Password' }).click();
  await expect(page.getByText('That is not your current password.')).toBeVisible();
});
