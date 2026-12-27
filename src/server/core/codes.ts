import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { and, eq, inArray } from 'drizzle-orm';
import QRCode from 'qrcode';
import { codes } from '../db/schema/links';
import { organizations } from '../db/schema/org';
import type { Ctx } from './context';
import { invalid, notFound } from './records';

// No letters or digits that are easily confused when read aloud or typed.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const findCode = async (ctx: Ctx, code: string) =>
  (await ctx.db.select().from(codes).where(and(eq(codes.organizationId, ctx.orgId), eq(codes.code, code))))[0];

/** A code no location, asset or part here is using. */
export async function generateCode(ctx: Ctx): Promise<string> {
  for (;;) {
    const code = Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    if (!(await findCode(ctx, code))) return code;
  }
}

/** `code` undefined means it is not being changed. */
export async function setCode(ctx: Ctx, subjectType: 'location' | 'asset' | 'part', subjectId: string, code: string | null | undefined): Promise<void> {
  if (code === undefined) return;
  await ctx.db.delete(codes).where(and(eq(codes.organizationId, ctx.orgId), eq(codes.subjectId, subjectId)));
  if (!code) return;
  const added = await ctx.db.insert(codes).values({ organizationId: ctx.orgId, code, subjectType, subjectId }).onConflictDoNothing().returning();
  if (!added.length) throw invalid('code', 'Another location, asset or part already uses this code.');
}

export async function releaseCodes(ctx: Ctx, subjectIds: string[]): Promise<void> {
  await ctx.db.delete(codes).where(and(eq(codes.organizationId, ctx.orgId), inArray(codes.subjectId, subjectIds)));
}

const escape = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let emblem: string | undefined;
/** The center's small emblem, read once. */
const emblemData = () => (emblem ??= `data:image/png;base64,${readFileSync(fileURLToPath(new URL('../../web/public/brand/email-logo.png', import.meta.url))).toString('base64')}`);

/** A sticker to print: the code as a QR picture, with the emblem, the organization's name and the code written under it. */
export async function codeLabel(ctx: Ctx, code: string): Promise<string> {
  if (!(await findCode(ctx, code))) throw notFound();
  const [org] = await ctx.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ctx.orgId));
  const qr = await QRCode.toString(code, { type: 'svg', margin: 1 });
  const box = /viewBox="([^"]+)"/.exec(qr)?.[1] ?? '0 0 33 33';
  const inner = qr.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const name = org?.name ?? '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 330" width="260" height="330" font-family="Arial,Helvetica,sans-serif">
<rect x="1" y="1" width="258" height="328" rx="12" fill="#fff" stroke="#c9d3cd" stroke-width="2"/>
<svg x="20" y="18" width="220" height="220" viewBox="${box}" shape-rendering="crispEdges">${inner}</svg>
<image x="20" y="252" width="50" height="62" href="${emblemData()}"/>
<text x="80" y="272" font-size="${name.length > 24 ? 11 : 14}" font-weight="bold" fill="#1a452f">${escape(name.slice(0, 32))}</text>
<text x="80" y="292" font-size="12" fill="#3d4a43">Scan to report or view</text>
<text x="80" y="312" font-size="13" font-family="Consolas,Menlo,monospace" fill="#1c2430">${escape(code)}</text>
</svg>`;
}
