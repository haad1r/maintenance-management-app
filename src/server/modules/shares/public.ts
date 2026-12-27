import { and, desc, eq, isNull } from 'drizzle-orm';
import type { z } from 'zod';
import type { FileRef } from '../../../shared/contracts/common';
import type { guestComment, guestStatus, PublicShare } from '../../../shared/contracts/share';
import { isField, shownItems, type Answers, type Item } from '../../../shared/procedure';
import type { Clock } from '../../core/clock';
import { inTx, scoped, type Ctx } from '../../core/context';
import { findRecord, recordRefs } from '../../core/crud';
import { AppError } from '../../core/errors';
import type { EventBus } from '../../core/events';
import { invalid, notFound } from '../../core/records';
import type { Db } from '../../db/client';
import { activity } from '../../db/schema/activity';
import { procedureAnswers } from '../../db/schema/answers';
import { assets } from '../../db/schema/assets';
import { users } from '../../db/schema/auth';
import { comments } from '../../db/schema/comments';
import { locations } from '../../db/schema/locations';
import { organizations } from '../../db/schema/org';
import { shares } from '../../db/schema/shares';
import { workorders } from '../../db/schema/workorders';
import { insertComment } from '../comments/service';
import { filesOf } from '../files/service';
import { checkSent } from '../files/strangers';
import { isOverdue } from '../workorders/dates';
import { metersIn } from '../procedures/service';
import { versionsById } from '../workorders/procedure';
import { applyStatus } from '../workorders/service';
import { working } from './active';

const COMMENTS_SHOWN = 200;

/** Someone who followed the link to one work order, without signing in. */
export interface Guest {
  /** Can reach every work order, so nothing here may look one up by what the guest sent. */
  ctx: Ctx;
  share: typeof shares.$inferSelect;
  organization: typeof organizations.$inferSelect;
}

export async function openShare(deps: { db: Db; clock: Clock; events: EventBus; baseUrl: string }, token: string): Promise<Guest> {
  const [row] = await deps.db
    .select({ share: shares, organization: organizations })
    .from(shares)
    .innerJoin(organizations, eq(organizations.id, shares.organizationId))
    .innerJoin(workorders, and(eq(workorders.id, shares.workorderId), isNull(workorders.deletedAt)))
    .where(eq(shares.token, token));
  if (!row) throw notFound();
  const ctx: Ctx = {
    db: deps.db,
    events: deps.events,
    orgId: row.organization.id,
    userId: '',
    membershipId: '',
    permissions: new Set(['workorder.view', 'workorder.change_status']),
    visibility: 'full',
    timeZone: row.organization.timeZone,
    baseUrl: deps.baseUrl,
    now: () => deps.clock.now(),
  };
  if (!(await deps.db.$count(shares, and(eq(shares.id, row.share.id), working(ctx))))) throw notFound();
  return { ...row, ctx };
}

/** Who does what stays inside the organization. */
const withoutPeople = (i: Item): Item => (isField(i) ? { ...i, assignees: { people: [], teams: [] } } : i);

export async function describeShare({ ctx, share, organization }: Guest): Promise<PublicShare> {
  const wo = await findRecord(ctx, workorders, share.workorderId);
  const at = (f: FileRef): FileRef => {
    const url = `/api/v1/public/shares/${share.token}/files/${f.id}`;
    return { ...f, url, thumbnailUrl: f.thumbnailUrl && `${url}/thumbnail` };
  };
  const attached = (await filesOf(ctx, 'workorder', [wo.id])).get(wo.id)!;
  const places = await recordRefs(ctx, locations, [wo.locationId]);
  const machines = await recordRefs(ctx, assets, [wo.assetId]);

  const used = (await versionsById(ctx, [wo.procedureVersionId])).get(wo.procedureVersionId ?? '');
  let procedure: PublicShare['procedure'] = null;
  if (used) {
    const { version } = used;
    const rows = await ctx.db.select().from(procedureAnswers).where(and(eq(procedureAnswers.workorderId, wo.id), eq(procedureAnswers.versionId, version.id)));
    const answers: Answers = Object.fromEntries(rows.map((r) => [r.fieldId, r.value]));
    const items = shownItems(version.items, answers);
    const shown = new Set(items.map((i) => i.id));
    const instructions = new Set(items.flatMap((i) => (isField(i) ? i.fileIds : [])));
    const given = rows.filter((r) => shown.has(r.fieldId));
    const sent = await filesOf(ctx, 'answer', given.map((r) => r.id));
    procedure = {
      name: used.name,
      items: items.map(withoutPeople),
      meters: await metersIn(ctx, items),
      files: (await filesOf(ctx, 'procedure_version', [version.id])).get(version.id)!.files.filter((f) => instructions.has(f.id)).map(at),
      answers: Object.fromEntries(given.map((r) => [r.fieldId, { value: r.value, files: [...sent.get(r.id)!.pictures, ...sent.get(r.id)!.files].map(at) }])),
    };
  }

  const said = await ctx.db
    .select({ comment: comments, guest: activity.guestName, author: users.name })
    .from(comments)
    .innerJoin(activity, eq(activity.seq, comments.activitySeq))
    .leftJoin(users, eq(users.id, comments.authorId))
    .where(and(scoped(ctx, comments), eq(comments.shareId, share.id)))
    .orderBy(desc(comments.activitySeq))
    .limit(COMMENTS_SHOWN);
  const added = await filesOf(ctx, 'comment', said.map((s) => s.comment.id));
  const { title, description, number, status, priority, dueDate, dueTime, startDate, startTime } = wo;
  return {
    organization: { name: organization.name, colour: organization.colour, hasLogo: organization.logoFileId !== null, timeZone: organization.timeZone, dateFormat: organization.dateFormat },
    canUpdate: share.canUpdate,
    title, description, number, status, priority, dueDate, dueTime, startDate, startTime,
    overdue: isOverdue(wo, ctx.now(), ctx.timeZone),
    location: places.get(wo.locationId ?? '')?.name ?? null,
    asset: machines.get(wo.assetId ?? '')?.name ?? null,
    pictures: attached.pictures.map(at),
    files: attached.files.map(at),
    procedure,
    comments: said.reverse().map(({ comment: c, guest, author }) => ({ id: c.id, name: guest ?? author ?? 'Someone', guest: c.authorId === null, body: c.body, files: added.get(c.id)!.files.map(at), at: c.createdAt })),
  };
}

/** Exactly the files that the page shows. */
export async function requireShown(guest: Guest, fileId: string): Promise<void> {
  const { pictures, files, procedure, comments: said } = await describeShare(guest);
  const all = [...pictures, ...files, ...(procedure?.files ?? []), ...Object.values(procedure?.answers ?? {}).flatMap((a) => a.files), ...said.flatMap((c) => c.files)];
  if (!all.some((f) => f.id === fileId)) throw notFound();
}

export function requireUpdates({ share }: Pick<Guest, 'share'>): void {
  if (!share.canUpdate) throw new AppError('forbidden', 'This link is only for looking.');
}

/** Looks again once no one else can change it, so a link that was just stopped takes nothing more. */
async function asGuest(guest: Guest, name: string, run: (tx: Ctx) => Promise<unknown>): Promise<void> {
  await inTx({ ...guest.ctx, guest: name }, async (tx) => {
    const [share] = await tx.db.select().from(shares).where(and(eq(shares.id, guest.share.id), working(tx)));
    if (!share) throw notFound();
    requireUpdates({ share });
    await run(tx);
  });
}

export const addGuestComment = (guest: Guest, { name, body, fileIds }: z.output<typeof guestComment>): Promise<void> =>
  asGuest(guest, name, async (tx) => {
    await checkSent(tx, { shareId: guest.share.id }, 'fileIds', fileIds);
    await insertComment(tx, guest.share.workorderId, { body, fileIds, mentions: [], shareId: guest.share.id });
  });

export const setGuestStatus = (guest: Guest, { name, status }: z.output<typeof guestStatus>): Promise<void> =>
  asGuest(guest, name, async (tx) => {
    const { status: now } = await findRecord(tx, workorders, guest.share.workorderId, true);
    if (now === 'done') throw invalid('status', 'This work is finished already.');
    await applyStatus(tx, guest.share.workorderId, status);
  });
