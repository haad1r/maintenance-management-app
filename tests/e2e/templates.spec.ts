import { expect, test } from '@playwright/test';

test('a template is made and then used for a new work order', async ({ page }) => {
  await page.goto('/workorderblueprints');
  await expect(page.getByRole('heading', { name: 'Work Order Templates' })).toBeVisible();
  await page.getByRole('button', { name: 'New Work Order Template' }).click();
  await page.getByLabel('Title', { exact: true }).fill('Change the hallway lamps');
  const row = (name: string) => page.getByRole('group', { name, exact: true });
  await row('Description').getByRole('textbox').fill('Use the long ladder');
  await row('Priority').getByRole('checkbox', { name: 'Required Field' }).click();
  await row('Vendors').getByRole('button', { name: 'Hide Vendors' }).click();
  await page.getByLabel('Title', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/looks/template-editor.png' });
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Use in New Work Order' })).toBeVisible();
  await page.screenshot({ path: 'test-results/looks/template-library.png' });

  await page.goto('/workorders');
  await page.getByRole('button', { name: 'More ways to create' }).click();
  await page.getByRole('menuitem', { name: 'Use a Template' }).click();
  await expect(page.getByRole('option', { name: /hallway lamps/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/looks/template-choose.png' });
  await page.getByRole('option', { name: /hallway lamps/ }).click();
  const form = page.getByRole('form', { name: 'New Work Order' });
  await expect(form.getByLabel('Description')).toHaveValue('Use the long ladder');
  await expect(form.getByRole('button', { name: 'Vendors' })).toHaveCount(0);
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(form.getByText('Required', { exact: true })).toBeInViewport();
  await page.screenshot({ path: 'test-results/looks/template-used.png' });
  await form.getByRole('radio', { name: 'High' }).click();
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Change the hallway lamps' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Change the hallway lamps', exact: true })).toBeVisible();
});
