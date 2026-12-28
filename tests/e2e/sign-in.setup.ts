import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('the first Administrator chooses a password and signs in', async ({ page }) => {
  await page.goto(readFileSync('.data/e2e/first-link.txt', 'utf8'));
  for (const box of await page.locator('input[type=password]').all()) await box.fill('correct horse battery');
  await page.locator('button[type=submit]').click();
  if (await page.getByLabel('Email').waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
    await page.getByLabel('Email').fill('sam@example.com');
    await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign In' }).click();
  }
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await page.context().storageState({ path: 'test-results/.auth/admin.json' });
});
