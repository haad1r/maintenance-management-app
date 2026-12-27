import { screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { routes } from '../../src/web/app';
import { renderRoutes, stubServer } from '../helpers/web';

const category = { id: 'c1', name: 'Plumbing', icon: 'tag', colour: 'blue', createdBy: null, createdAt: '2026-12-01T15:00:00Z', updatedAt: '2026-12-01T15:00:00Z', version: 1 };

test('the first record does not open over a page that was just asked for, whenever the list arrives', async () => {
  for (let ticks = 0; ticks < 24; ticks++) {
    let arrive = () => {};
    stubServer({ 'GET /categories': () => new Promise((done) => (arrive = () => done({ items: [category], total: 1 }))), 'GET /categories/:id': category });
    const { router, unmount } = renderRoutes(routes, '/tags');
    const button = await screen.findByRole('button', { name: 'New Category' });
    await expect.poll(() => arrive.name).toBe('arrive');
    arrive();
    for (let n = 0; n < ticks; n++) await Promise.resolve();
    button.click();
    await new Promise((done) => setTimeout(done, 60));
    expect([ticks, router.state.location.pathname]).toEqual([ticks, '/tags/create']);
    unmount();
  }
});
