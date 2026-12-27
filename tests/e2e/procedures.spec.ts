import { expect, test } from '@playwright/test';

test('a procedure is written, filled in on a work order, and leads to corrective work', async ({ page }) => {
  await page.goto('/procedures');
  await page.getByRole('button', { name: 'New Procedure Template' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Weekly roof walk');
  const add = page.getByRole('toolbar', { name: 'Add' });
  const field = async (name: string, type?: string) => {
    await add.getByRole('button', { name: 'Field' }).click();
    await page.getByLabel('Field Name').fill(name);
    if (!type) return;
    await page.getByRole('combobox', { name: 'Type' }).click();
    await page.getByRole('option', { name: type, exact: true }).click();
  };
  await add.getByRole('button', { name: 'Section' }).click();
  await page.getByLabel('Section Title').fill('Outside');
  await field('Ladder is safe');
  await field('Tiles', 'Inspection Check');
  await field('What is broken?', 'Text');
  await page.getByRole('combobox', { name: 'Show Only When' }).click();
  await page.getByRole('option', { name: 'Tiles' }).click();
  await page.getByRole('checkbox', { name: 'Fail' }).click();
  await page.getByRole('checkbox', { name: 'Required' }).click();
  await field('Checked by', 'Signature');
  await page.screenshot({ path: 'test-results/looks/procedure-editor.png' });
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByRole('button', { name: 'Use in New Work Order' })).toBeVisible();
  await page.screenshot({ path: 'test-results/looks/procedure-library.png' });

  await page.getByRole('button', { name: 'Use in New Work Order' }).click();
  await page.getByLabel('Title').fill('Walk the roof');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const form = page.getByRole('region', { name: 'Weekly roof walk' });
  await form.getByRole('checkbox', { name: 'Ladder is safe' }).click();
  await form.getByRole('radio', { name: 'Fail' }).click();
  await page.getByRole('radio', { name: 'Done' }).click();
  await expect(page.getByText('Fill in “What is broken?” first.')).toBeVisible();
  await expect(form.getByRole('region', { name: 'What is broken?' })).toBeFocused();
  await page.screenshot({ path: 'test-results/looks/procedure-missing.png' });
  // Jumping to the field scrolls the answers, never the panel around them.
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeInViewport({ ratio: 1 });
  await form.getByRole('textbox', { name: 'What is broken?' }).fill('Two tiles by the dome');

  const pad = form.getByRole('img', { name: /Draw here/ });
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 30, { steps: 5 });
  await page.mouse.move(box.x + 500, box.y + 90, { steps: 5 });
  await page.mouse.up();
  await form.getByRole('button', { name: 'Save Signature' }).click();
  await expect(form.getByRole('img', { name: 'signature.png' })).toBeVisible();
  await page.screenshot({ path: 'test-results/looks/procedure-signed.png' });
  await page.getByRole('radio', { name: 'Done' }).click();
  await expect(form.getByRole('checkbox', { name: 'Ladder is safe' })).toBeDisabled();

  await form.getByRole('button', { name: 'Create Corrective Work Order' }).click();
  await expect(page.getByLabel('Title')).toHaveValue('Failed: Tiles');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('link', { name: /Walk the roof/ }).click();
  await expect(form.getByRole('link', { name: /Failed: Tiles/ })).toBeVisible();
});
