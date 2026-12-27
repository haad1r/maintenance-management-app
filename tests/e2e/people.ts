import { readFileSync } from 'node:fs';
import type { APIRequestContext, Browser, Page } from '@playwright/test';

const HEADERS = { origin: 'http://localhost:3100' };

/** The newest invitation link sent to this address, from the server's printed output. */
export async function inviteLink(email: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const link = readFileSync('.data/e2e/server.log', 'utf8').split(`Email to ${email}`).at(-1)?.match(/http\S+\/invite\/\S+/)?.[0];
    if (link) return link;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No invitation was printed for ${email}`);
}

/** Invites someone, follows the link the server printed, and returns their own signed-in window. */
export async function joinAs(browser: Browser, admin: APIRequestContext, name: string, opts: { limited?: boolean } = {}): Promise<{ page: Page; id: string }> {
  const email = `${name.toLowerCase().replace(/\W+/g, '.')}@example.com`;
  const roles = await (await admin.get('/api/v1/roles')).json();
  const role = (roles.items ?? roles).find((r: { preset: string }) => r.preset === 'full_user');
  const sent = await admin.post('/api/v1/people/invites', { headers: HEADERS, data: { emails: [email], roleId: role.id } });
  if (!sent.ok()) throw new Error(await sent.text());
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto(await inviteLink(email));
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Choose a password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Join' }).click();
  await page.getByRole('navigation').first().waitFor();
  const people = await (await admin.get('/api/v1/people')).json();
  const person = people.items.find((p: { email: string }) => p.email === email);
  if (opts.limited) {
    const changed = await admin.patch(`/api/v1/people/${person.id}`, { headers: HEADERS, data: { version: person.version, visibility: 'limited' } });
    if (!changed.ok()) throw new Error(await changed.text());
  }
  return { page, id: person.id };
}
