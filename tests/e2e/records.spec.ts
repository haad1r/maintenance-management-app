import { expect, type Page, test } from '@playwright/test';

const details = (page: Page) => page.getByRole('region', { name: 'Details' });
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function create(page: Page, path: string, noun: string, name: string, fill?: () => Promise<void>) {
  await page.goto(path);
  await page.getByRole('button', { name: `New ${noun}` }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await fill?.();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(details(page).getByRole('heading', { name, exact: true })).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test('locations, categories, vendors and assets are created and linked', async ({ page }) => {
  await create(page, '/locations', 'Location', 'First Floor', () => page.getByLabel('Address').fill('1 Harbor Way'));
  await expect(details(page).getByText('1 Harbor Way')).toBeVisible();
  await details(page).getByRole('link', { name: 'Create Sub-Location' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Kitchen');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(details(page).getByRole('heading', { name: 'Kitchen', exact: true })).toBeVisible();

  await create(page, '/tags', 'Category', 'Refrigeration', () => page.getByRole('radio', { name: 'snowflake' }).click());

  await create(page, '/vendors', 'Vendor', 'Bright Plumbing', async () => {
    await page.getByRole('button', { name: 'New Contact' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Full Name').fill('Lee Test');
    await dialog.getByLabel('Email').fill('lee@example.com');
    await dialog.getByRole('button', { name: 'Save' }).click();
  });
  await expect(details(page).getByText('lee@example.com')).toBeVisible();

  await create(page, '/assets', 'Asset', 'Cold Room', async () => {
    await page.getByLabel('Pictures').setInputFiles({ name: 'cold.png', mimeType: 'image/png', buffer: PICTURE });
    await expect(page.getByRole('img', { name: 'cold.png' })).toBeVisible();
    await page.getByRole('button', { name: 'Location', exact: true }).last().click();
    await page.getByRole('combobox', { name: 'Search Location' }).fill('Kitch');
    await page.getByRole('option', { name: /Kitchen/ }).click();
    await page.getByRole('button', { name: 'Generate Code' }).click();
    await expect(page.getByLabel('QR Code/Barcode')).not.toHaveValue('');
  });
  await details(page).getByRole('tab', { name: 'Details' }).click();
  await expect(details(page).getByRole('img', { name: /QR code/ })).toBeVisible();
  await expect(details(page).getByRole('link', { name: 'Kitchen' })).toBeVisible();
});

test('an asset goes offline, and is found through the location above its own', async ({ page }) => {
  await page.goto('/assets');
  await details(page).getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Offline' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Planned', exact: true }).click();
  await dialog.getByLabel('Reason').fill('Yearly service');
  await dialog.getByRole('button', { name: 'Update Status' }).click();
  await details(page).getByRole('tab', { name: 'History' }).click();
  await expect(details(page).getByText('Yearly service')).toBeVisible();

  await page.getByRole('button', { name: 'Location', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search Location' }).fill('First');
  await page.getByRole('option', { name: /First Floor/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Location: First Floor' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Assets' }).getByRole('link', { name: /Cold Room/ })).toBeVisible();
  await page.getByRole('button', { name: 'Views' }).or(page.getByRole('button', { name: 'Panel View' })).first().click();
  await page.getByRole('menuitem', { name: 'Table View' }).click();
  await expect(page.getByText('Showing 1 - 1 of 1 assets')).toBeVisible();
});

test('a second window is told when its copy is out of date', async ({ page, context }) => {
  await page.goto('/assets?view=panel');
  await details(page).getByRole('button', { name: 'Edit' }).click();
  const other = await context.newPage();
  await other.goto(page.url());
  await other.getByLabel('Model').fill('CR-1');
  await page.getByLabel('Manufacturer').fill('Acme');
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(details(page).getByRole('heading', { name: 'Cold Room' })).toBeVisible();
  await other.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(other.getByText(/Someone else changed this/)).toBeVisible();
  await other.getByRole('button', { name: 'Load Latest' }).click();
  await expect(other.getByLabel('Manufacturer')).toHaveValue('Acme');
  await expect(other.getByLabel('Model')).toHaveValue('CR-1');
  await other.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(details(other).getByRole('heading', { name: 'Cold Room' })).toBeVisible();
});

test('deleting a location can move what is inside it up', async ({ page }) => {
  await page.goto('/locations?view=panel');
  await expect(details(page).getByRole('heading', { name: 'First Floor' })).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('radio', { name: /Move/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('region', { name: 'Locations' }).getByRole('link', { name: 'Kitchen' })).toBeVisible();
  await expect(page.getByRole('link', { name: /First Floor/ })).toHaveCount(0);
});
