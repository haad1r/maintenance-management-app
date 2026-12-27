import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { joinAs } from './people';

test('two people write to each other, live, and reply in a thread', async ({ page, browser, request }) => {
  const kim = await joinAs(browser, request, 'Kim Writer');
  await kim.page.goto('/support');
  await page.goto('/messages');
  await expect(page.getByRole('heading', { name: 'All Team' })).toBeVisible();
  await expect(page.getByRole('log')).toContainText('Joined');
  const box = page.getByRole('textbox', { name: 'Write a message' });
  await box.fill('The north door sticks.');
  await box.press('Enter');
  await expect(box).toHaveValue('');
  await expect(box).toBeFocused();
  // Kim sees the number without doing anything.
  const menu = kim.page.getByRole('navigation', { name: 'Main' });
  await expect(menu.getByRole('link', { name: /Messages/ }).getByRole('img', { name: /unread/ })).toBeVisible();
  await kim.page.goto('/messages');
  await expect(kim.page.getByRole('log')).toContainText('The north door sticks.');
  await expect(menu.getByRole('link', { name: /Messages/ }).getByRole('img', { name: /unread/ })).toHaveCount(0);
  for (let i = 1; i <= 25; i++) {
    const kimBox = kim.page.getByRole('textbox', { name: 'Write a message' });
    await kimBox.fill(`Note ${i}\nwith a second line`);
    await kimBox.press('Enter');
    await expect(kimBox).toHaveValue('');
  }
  // The newest stays in view as messages arrive.
  await expect(page.getByText('Note 25')).toBeInViewport();
  await page.screenshot({ path: 'test-results/looks/messages.png' });

  const line = page.getByRole('listitem').filter({ hasText: /Note 25/ }).last();
  await line.hover();
  await line.getByRole('button', { name: 'Reply in thread' }).click();
  await page.getByRole('textbox', { name: 'Write a reply' }).fill('Thank you');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('log')).toContainText('1 reply');
  await page.screenshot({ path: 'test-results/looks/messages-thread.png' });
  await expect(kim.page.getByRole('navigation', { name: 'Kinds of messages' }).getByRole('img', { name: '1 unread' })).toBeVisible();

  await page.keyboard.press('Control+k');
  await page.keyboard.type('north door');
  await expect(page.getByRole('option', { name: /north door/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/looks/messages-search.png' });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('log').getByText('The north door sticks.')).toBeInViewport();

  await page.getByRole('button', { name: 'New Message' }).click();
  await page.getByRole('button', { name: 'To', exact: true }).click();
  await page.getByRole('option').first().click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'View Conversation Information' }).click();
  await page.screenshot({ path: 'test-results/looks/messages-information.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const found = await new AxeBuilder({ page }).analyze();
  expect(found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
  await kim.page.context().close();
});
