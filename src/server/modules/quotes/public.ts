import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { z } from 'zod';
import type { answerQuote, PublicQuote } from '../../../shared/contracts/quote';
import { costOf } from '../../../shared/money';
import { quoteTotals } from '../../../shared/quotes';
import type { Clock } from '../../core/clock';
import { inTx, type Ctx } from '../../core/context';
import { findRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import type { EventBus } from '../../core/events';
import { invalid, notFound } from '../../core/records';
import type { Storage } from '../../core/storage';
import type { Db } from '../../db/client';
import { customers } from '../../db/schema/customers';
import { organizations } from '../../db/schema/org';
import { quotes } from '../../db/schema/quotes';
import { linkFiles, saveFile } from '../files/service';
import { isExpired, settle } from './service';

/** Someone who followed the link to one quote, without signing in. */
export interface Reader {
  ctx: Ctx;
  quote: typeof quotes.$inferSelect;
  customer: string;
  organization: typeof organizations.$inferSelect;
}

export async function openQuote(deps: { db: Db; clock: Clock; events: EventBus; baseUrl: string }, token: string): Promise<Reader> {
  const [row] = await deps.db
    .select({ quote: quotes, organization: organizations, customer: customers.name })
    .from(quotes)
    .innerJoin(organizations, eq(organizations.id, quotes.organizationId))
    .innerJoin(customers, eq(customers.id, quotes.customerId))
    .where(and(eq(quotes.token, token), isNotNull(quotes.token), isNull(quotes.deletedAt)));
  if (!row) throw notFound();
  const { organization } = row;
  const ctx: Ctx = {
    db: deps.db,
    events: deps.events,
    orgId: organization.id,
    userId: '',
    membershipId: '',
    permissions: new Set(),
    visibility: 'limited',
    timeZone: organization.timeZone,
    baseUrl: deps.baseUrl,
    now: () => deps.clock.now(),
  };
  return { ...row, ctx };
}

export function describeQuote({ ctx, quote: q, customer, organization: o }: Reader): PublicQuote {
  return {
    organization: { name: o.name, colour: o.colour, address: o.address, hasLogo: o.logoFileId !== null, timeZone: o.timeZone, dateFormat: o.dateFormat, currency: o.currency },
    number: q.number,
    title: q.title,
    customer,
    status: q.status as PublicQuote['status'],
    lines: q.lines.map(({ partId, ...l }) => ({ ...l, totalCents: costOf(l.quantity, l.unitCents) })),
    taxPercent: q.taxPercent,
    ...quoteTotals(q),
    terms: q.terms,
    validUntil: q.validUntil,
    expired: isExpired(ctx, q),
    customerOrderNumber: q.customerOrderNumber,
    sentAt: q.sentAt,
    signedName: q.signedName,
    decidedAt: q.decidedAt,
    version: q.version,
  };
}

export async function answer(reader: Reader, storage: Storage, input: z.output<typeof answerQuote>): Promise<void> {
  const { ctx, quote } = reader;
  await inTx({ ...ctx, guest: input.name }, async (tx) => {
    // Looked up again now that nobody else can change it: it may have been taken back meanwhile.
    const now = await findRecord(tx, quotes, quote.id, true);
    if (now.token !== quote.token) throw notFound();
    if (isExpired(tx, now)) throw new AppError('invalid', 'This quote is no longer valid. Ask for a new one.');
    const { version, name } = input;
    if (input.status === 'denied') return settle(tx, quote.id, version, { status: 'denied', reason: input.reason, signedName: name });
    await settle(tx, quote.id, version, { status: 'approved', reason: '', signedName: name, ...(input.customerOrderNumber === undefined ? {} : { customerOrderNumber: input.customerOrderNumber }) });
    const picture = Buffer.from(input.signature.slice(input.signature.indexOf(',') + 1), 'base64');
    const saved = await saveFile(tx, storage, 'signature.png', picture).catch((err: unknown) => {
      if (err instanceof AppError) throw invalid('signature', 'This signature could not be read. Please sign again.');
      throw err;
    });
    await linkFiles(tx, 'quote', quote.id, { pictures: [saved.id] });
  });
}
