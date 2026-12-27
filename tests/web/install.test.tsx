import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { routes } from '../../src/web/app';
import { offerInstall } from '../../src/web/install';
import { renderRoutes, stubServer } from '../helpers/web';

/** A phone, and whether the app was opened from the home screen. */
const phone = (installed = false) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width') || (installed && query.includes('standalone')), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
const ua = (text: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(text);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
/** What Chrome on Android hands over when the app may be installed. */
const chromeOffers = () => {
  const prompt = vi.fn(async () => {});
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) });
  act(() => void window.dispatchEvent(event));
  return prompt;
};

beforeEach(() => {
  localStorage.clear();
  offerInstall.reset();
});
afterEach(() => vi.restoreAllMocks());

test('on Android, Install puts the app on the home screen, and the offer goes away', async () => {
  phone();
  stubServer({});
  const { user } = renderRoutes(routes, '/support');
  await screen.findByRole('navigation', { name: 'Main' });
  expect(screen.queryByRole('region', { name: 'Add to Home Screen' })).toBeNull();
  const prompt = chromeOffers();
  const offer = await screen.findByRole('region', { name: 'Add to Home Screen' });
  await user.click(within(offer).getByRole('button', { name: 'Install' }));
  expect(prompt).toHaveBeenCalled();
  act(() => void window.dispatchEvent(new Event('appinstalled')));
  expect(screen.queryByRole('region', { name: 'Add to Home Screen' })).toBeNull();
});

test('on an iPhone, it says where to tap; Not now is remembered', async () => {
  phone();
  ua(IPHONE);
  stubServer({});
  const { user, unmount } = renderRoutes(routes, '/support');
  const offer = await screen.findByRole('region', { name: 'Add to Home Screen' });
  expect(offer).toHaveTextContent('tap Share');
  expect(offer).toHaveTextContent('Add to Home Screen');
  await user.click(within(offer).getByRole('button', { name: 'Not now' }));
  expect(screen.queryByRole('region', { name: 'Add to Home Screen' })).toBeNull();
  unmount();
  renderRoutes(routes, '/support');
  await screen.findByRole('navigation', { name: 'Main' });
  expect(screen.queryByRole('region', { name: 'Add to Home Screen' })).toBeNull();
});

test('More always says how, unless the app is already on the home screen', async () => {
  phone();
  localStorage.setItem('hic-install-later', '1');
  stubServer({});
  const { unmount } = renderRoutes(routes, '/more');
  expect(await screen.findByRole('region', { name: 'Add to Home Screen' })).toHaveTextContent(/browser’s menu/);
  unmount();
  phone(true);
  ua(IPHONE);
  renderRoutes(routes, '/more');
  await screen.findByRole('navigation', { name: 'All sections' });
  expect(screen.queryByRole('region', { name: 'Add to Home Screen' })).toBeNull();
});
