import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { quotePath, type createQuote, type decideQuote, type Quote, type sendQuote, type updateQuote } from '../../../shared/contracts/quote';
import type { Page } from '../../../shared/filters';
import { costOf } from '../../../shared/money';
import { QUOTE_STATUSES, quoteTotals } from '../../../shared/quotes';
import { recordActivity } from '../../core/activity';
import { inTx, type Ctx } from '../../core/context';
import { changeReference, createRecord, deleteRecord, findRecord, recordRefs, requireRecords, updateRecord } from '../../core/crud';
import { AppError } from '../../core/errors';
import { listQuery, textFilter, uuidFilter, type ListParams, type ListSpec } from '../../core/listing';
import { nextNumber } from '../../core/numbers';
import { queueEmail } from '../../core/outbox';
import { personRefs } from '../../core/people';
import { requireOwnOrAny, requirePermission } from '../../core/permissions';
import { invalid, stale } from '../../core/records';
import { newToken } from '../../core/token';
import type { Changes } from '../../db/schema/activity';
import { customers } from '../../db/schema/customers';
import { organizations } from '../../db/schema/org';
import { parts } from '../../db/schema/parts';
import { quoteCounters, quotes, type SavedLine } from '../../db/schema/quotes';
import { requests } from '../../db/schema/requests';
import { workorders } from '../../db/schema/workorders';
import { filesOf, linkFiles } from '../files/service';
import { notify } from '../notifications/notify';
import { wallClock } from '../workorders/dates';

type Row = typeof quotes.$inferSelect;
type Input = Omit<z.output<typeof updateQuote>, 'version'>;

const customerName = sql`(select ${customers.name} from ${customers} where ${customers.id} = ${quotes.customerId})`;
const lineText = sql`(select string_agg(l->>'description', ' ') from jsonb_array_elements(${quotes.lines}) l)`;
const spec: ListSpec<typeof quotes> = {
  table: quotes,
  searchable: [quotes.title, sql`('#' || ${quotes.number})`, quotes.customerOrderNumber, customerName, lineText],
  filters: { status: textFilter(quotes.status, QUOTE_STATUSES), customer: uuidFilter(quotes.customerId), creator: uuidFilter(quotes.createdBy) },
  sorts: { number: quotes.number, title: quotes.title, validUntil: quotes.validUntil, createdAt: quotes.createdAt, updatedAt: quotes.updatedAt },
  defaultSort: 'number:desc',
};

export const isExpired = (ctx: Ctx, { status, validUntil }: Pick<Row, 'status' | 'validUntil'>) => status === 'sent' && validUntil !== null && validUntil < wallClock(ctx.now(), ctx.timeZone).date;

async function present(ctx: Ctx, rows: Row[]): Promise<Quote[]> {
  if (!rows.length) return [];
  const owners = await recordRefs(ctx, customers, rows.map((r) => r.customerId));
  const partsById = await recordRefs(ctx, parts, rows.flatMap((r) => r.lines.map((l) => l.partId)));
  const people = await personRefs(ctx, rows.flatMap((r) => [r.createdBy, r.decidedBy]));
  const files = await filesOf(ctx, 'quote', rows.map((r) => r.id));
  const asked = rows.flatMap((r) => r.requestId ?? []);
  const requestRows = asked.length ? await ctx.db.select({ id: requests.id, number: requests.number, title: requests.title }).from(requests).where(and(eq(requests.organizationId, ctx.orgId), inArray(requests.id, asked))) : [];
  const made = rows.flatMap((r) => r.workorderId ?? []);
  const orders = made.length ? await ctx.db.select({ id: workorders.id, number: workorders.number }).from(workorders).where(and(eq(workorders.organizationId, ctx.orgId), isNull(workorders.deletedAt), inArray(workorders.id, made))) : [];
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    title: r.title,
    customer: owners.get(r.customerId)!,
    request: requestRows.find((x) => x.id === r.requestId) ?? null,
    status: r.status,
    lines: r.lines.map(({ partId, ...l }) => ({ ...l, part: partsById.get(partId ?? '') ?? null, totalCents: costOf(l.quantity, l.unitCents) })),
    taxPercent: r.taxPercent,
    ...quoteTotals(r),
    terms: r.terms,
    notes: r.notes,
    validUntil: r.validUntil,
    expired: isExpired(ctx, r),
    customerOrderNumber: r.customerOrderNumber,
    token: r.token,
    sentAt: r.sentAt,
    signedName: r.signedName,
    signature: (r.status === 'approved' && r.signedName && files.get(r.id)!.pictures[0]) || null,
    decidedAt: r.decidedAt,
    decidedBy: people.get(r.decidedBy ?? '') ?? null,
    denyReason: r.denyReason,
    workOrder: orders.find((o) => o.id === r.workorderId) ?? null,
    createdBy: people.get(r.createdBy ?? '') ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    version: r.version,
  }));
}

const fresh = async (ctx: Ctx, id: string) => (await present(ctx, [await findRecord(ctx, quotes, id)]))[0]!;

export async function listQuotes(ctx: Ctx, params: ListParams): Promise<Page<Quote>> {
  requirePermission(ctx, 'quote.view');
  const { items, total } = await listQuery(ctx, spec, params);
  return { items: await present(ctx, items), total };
}

export async function getQuote(ctx: Ctx, id: string): Promise<Quote> {
  requirePermission(ctx, 'quote.view');
  return fresh(ctx, id);
}

/** A part without a description gets the name it has now. */
async function named(ctx: Ctx, lines: NonNullable<Input['lines']>, before: SavedLine[]): Promise<SavedLine[]> {
  const ids = lines.flatMap((l) => l.partId ?? []);
  await requireRecords(ctx, parts, 'lines', ids, before.flatMap((l) => l.partId ?? []));
  const names = await recordRefs(ctx, parts, ids);
  return lines.map((l) => ({ ...l, description: l.description || names.get(l.partId ?? '')!.name }));
}

const inWords = (lines: SavedLine[]) => lines.map((l) => `${l.quantity} × ${l.description}`);

async function references(ctx: Ctx, before: Pick<Row, 'customerId' | 'requestId'> | null, input: Input): Promise<Changes> {
  if (input.requestId && input.requestId !== before?.requestId) {
    if (!(await ctx.db.$count(requests, and(eq(requests.organizationId, ctx.orgId), isNull(requests.deletedAt), eq(requests.id, input.requestId))))) throw invalid('requestId', 'This request is no longer available.');
  }
  return changeReference(ctx, customers, 'customerId', before?.customerId ?? null, input.customerId);
}

export async function addQuote(ctx: Ctx, input: z.output<typeof createQuote>): Promise<Quote> {
  requirePermission(ctx, 'quote.create');
  const row = await inTx(ctx, async (tx) => {
    const values = { ...input, lines: await named(tx, input.lines, []), number: await nextNumber(tx, quoteCounters) };
    return createRecord(tx, 'quote', quotes, values, (inner) => references(inner, null, input), async () => {});
  });
  return fresh(ctx, row.id);
}

export async function changeQuote(ctx: Ctx, id: string, { version, lines, ...input }: z.output<typeof updateQuote>): Promise<Quote> {
  await inTx(ctx, async (tx) => {
    const before = await findRecord(tx, quotes, id, true);
    const next = lines && (await named(tx, lines, before.lines));
    const row = await updateRecord(tx, 'quote', quotes, id, version, input, async (inner) => {
      if (before.status !== 'draft') throw new AppError('invalid', 'Only a draft can be changed. Take the quote back first.');
      const other = next && JSON.stringify(next) !== JSON.stringify(before.lines.map(({ kind, partId, description, quantity, unitCents }) => ({ kind, partId, description, quantity, unitCents })));
      return { ...(await references(inner, before, input)), ...(other ? { lines: { from: inWords(before.lines), to: inWords(next) } } : {}) };
    });
    if (next && row.version !== before.version) await tx.db.update(quotes).set({ lines: next }).where(eq(quotes.id, id));
  });
  return fresh(ctx, id);
}

/** Finds it for someone who may change it. */
async function mine(tx: Ctx, id: string, version?: number): Promise<Row> {
  const row = await findRecord(tx, quotes, id, true);
  requireOwnOrAny(tx, 'quote', 'edit', row.createdBy);
  if (version !== undefined && row.version !== version) throw stale();
  return row;
}

async function move(tx: Ctx, row: Row, verb: string, values: Partial<Row>, changes: Changes = {}): Promise<void> {
  await tx.db.update(quotes).set({ ...values, version: row.version + 1, updatedAt: tx.now() }).where(eq(quotes.id, row.id));
  await recordActivity(tx, { subjectType: 'quote', subjectId: row.id, verb, changes });
}

/** Also for sending the same link again. Only contacts of the customer can be written to. */
export async function send(ctx: Ctx, id: string, { version, emails }: z.output<typeof sendQuote>): Promise<Quote> {
  await inTx(ctx, async (tx) => {
    const row = await mine(tx, id, version);
    if (row.status !== 'draft' && row.status !== 'sent') throw new AppError('invalid', `This quote was already ${row.status}.`);
    if (row.validUntil && row.validUntil < wallClock(tx.now(), tx.timeZone).date) throw invalid('validUntil', 'This quote is only valid until a day that has passed. Change that first.');
    const customer = await findRecord(tx, customers, row.customerId);
    const known = customer.contacts.map((c) => c.email);
    if (emails.some((e) => !known.includes(e))) throw invalid('emails', 'This is no longer a contact of the customer.');
    const token = row.token ?? newToken();
    if (row.status === 'draft') await move(tx, row, 'sent', { status: 'sent', token, sentAt: tx.now(), sentBy: tx.userId });
    const [organization] = await tx.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, tx.orgId));
    for (const to of emails) {
      await queueEmail({ db: tx.db, orgId: tx.orgId }, {
        to,
        subject: `Quote #${row.number} from ${organization!.name}`,
        text: `${organization!.name} sent you a quote: ${row.title}.\n\nRead and answer it here:\n${tx.baseUrl}${quotePath(token)}${row.validUntil ? `\n\nIt is valid until ${row.validUntil}.` : ''}`,
      });
    }
  });
  return fresh(ctx, id);
}

/** The link stops working, so nobody can agree to what is about to change. */
export async function revise(ctx: Ctx, id: string, version: number): Promise<Quote> {
  await inTx(ctx, async (tx) => {
    const row = await mine(tx, id);
    if (row.status === 'draft') return;
    // The customer may have answered a moment ago.
    if (row.version !== version) throw stale();
    if (await orderOf(tx, row)) throw new AppError('invalid', 'There is a work order for this quote already.');
    await move(tx, row, 'revised', { status: 'draft', token: null, sentAt: null, sentBy: null, signedName: null, decidedAt: null, decidedBy: null, denyReason: '' });
    // It was given for what the quote said then.
    await linkFiles(tx, 'quote', id, { pictures: [] });
  });
  return fresh(ctx, id);
}

export interface Decision {
  status: 'approved' | 'denied';
  reason: string;
  /** Given by the customer themselves. */
  signedName?: string;
  customerOrderNumber?: string;
}
/** `version` is what the person deciding was looking at. */
export async function settle(tx: Ctx, id: string, version: number, { status, reason, signedName, customerOrderNumber }: Decision): Promise<void> {
  const row = await findRecord(tx, quotes, id, true);
  if (row.status !== 'sent') throw new AppError('invalid', row.status === 'draft' ? 'This quote has not been sent.' : `This quote was already ${row.status}.`);
  if (row.version !== version) throw stale();
  const denyReason = status === 'denied' ? reason : '';
  await move(tx, row, status, { status, denyReason, decidedAt: tx.now(), decidedBy: tx.userId || null, signedName: signedName ?? null, ...(customerOrderNumber === undefined ? {} : { customerOrderNumber }) }, denyReason ? { reason: { from: null, to: denyReason } } : {});
  await notify(tx, `quote_${status}`, { subjectType: 'quote', subjectId: id, title: row.title, number: row.number, detail: denyReason, path: `/quotes/${id}` }, [row.createdBy, row.sentBy].filter((p) => p !== null));
}

export async function decide(ctx: Ctx, id: string, { version, status, reason }: z.output<typeof decideQuote>): Promise<Quote> {
  await inTx(ctx, async (tx) => {
    await mine(tx, id);
    await settle(tx, id, version, { status, reason });
  });
  return fresh(ctx, id);
}

export const removeQuote = (ctx: Ctx, id: string) => deleteRecord(ctx, 'quote', quotes, id);

const orderOf = async (tx: Ctx, { workorderId }: Pick<Row, 'workorderId'>): Promise<boolean> =>
  workorderId !== null && (await tx.db.$count(workorders, and(eq(workorders.id, workorderId), isNull(workorders.deletedAt)))) > 0;

/** For a work order about to be made from it. */
export async function requireOrderable(tx: Ctx, id: string): Promise<{ customerId: string; requestId: string | null }> {
  requirePermission(tx, 'quote.view');
  const row = await findRecord(tx, quotes, id, true);
  if (row.status !== 'approved') throw invalid('quoteId', 'The customer has not approved this quote.');
  if (await orderOf(tx, row)) throw invalid('quoteId', 'There is a work order for this quote already.');
  const waiting = row.requestId ? await tx.db.$count(requests, and(eq(requests.id, row.requestId), eq(requests.status, 'pending'), isNull(requests.deletedAt))) : 0;
  return { customerId: row.customerId, requestId: waiting ? row.requestId : null };
}

export async function ordered(tx: Ctx, id: string, order: { id: string; number: number }): Promise<void> {
  const row = await findRecord(tx, quotes, id, true);
  await move(tx, row, 'ordered', { workorderId: order.id }, { workOrder: { from: null, to: order.number } });
}
