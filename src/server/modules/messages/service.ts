import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import type { Conversation, ConversationRef, FoundMessage, Message, MessagePage, messagePage, sendMessage, startConversation, Thread, ThreadSummary, updateConversation } from '../../../shared/contracts/message';
import type { PersonRef } from '../../../shared/contracts/people';
import { inTx, type Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import { publish } from '../../core/events';
import { escapeLike } from '../../core/listing';
import { personRefs } from '../../core/people';
import { requirePermission } from '../../core/permissions';
import { invalid, notFound } from '../../core/records';
import { conversationMembers, conversations, conversationStates, messages, threadReads } from '../../db/schema/messages';
import { teams } from '../../db/schema/teams';
import { filesOf, linkFiles } from '../files/service';
import { notify, readAbout, requote } from '../notifications/notify';
import { type ConversationRow, findConversation, isIn, participants, peopleIn, prepare, readable, welcome } from './access';

type Row = typeof messages.$inferSelect;
const MOST_SINCE = 500;

async function present(ctx: Ctx, rows: Row[]): Promise<Message[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const people = await personRefs(ctx, rows.flatMap((r) => [r.authorId, ...r.mentions]));
  const files = await filesOf(ctx, 'message', ids);
  const counts = await ctx.db
    .select({ parentId: messages.parentId, count: sql<number>`count(*)::int`, lastAt: sql<Date>`max(${messages.createdAt})`.mapWith(messages.createdAt) })
    .from(messages)
    .where(and(inArray(messages.parentId, ids), isNull(messages.deletedAt)))
    .groupBy(messages.parentId);
  return rows.map((r) => {
    const deleted = r.deletedAt !== null;
    const replies = counts.find((c) => c.parentId === r.id);
    return {
      id: r.id,
      seq: r.seq,
      kind: r.kind,
      author: people.get(r.authorId) ?? null,
      body: deleted ? '' : r.body,
      mentions: deleted ? [] : r.mentions.flatMap((m) => people.get(m) ?? []),
      files: deleted ? [] : files.get(r.id)!.files,
      at: r.createdAt,
      editedAt: r.editedAt,
      parentId: r.parentId,
      replies: { count: replies?.count ?? 0, lastAt: replies?.lastAt ?? null },
      deleted,
    };
  });
}
const one = async (ctx: Ctx, row: Row) => (await present(ctx, [row]))[0]!;

/** Names and people only, for showing where a message is. */
async function describe(ctx: Ctx, rows: ConversationRow[]) {
  const inside = await peopleIn(ctx, rows);
  // The other person of a direct conversation is named even after they have left the organization.
  const pairs = rows.filter((r) => r.kind === 'direct');
  const both = pairs.length ? await ctx.db.select().from(conversationMembers).where(inArray(conversationMembers.conversationId, pairs.map((r) => r.id))) : [];
  const people = await personRefs(ctx, [...[...inside.values()].flat(), ...both.map((m) => m.userId)]);
  const teamIds = rows.flatMap((r) => r.teamId ?? []);
  const teamRows = teamIds.length ? await ctx.db.select().from(teams).where(inArray(teams.id, teamIds)) : [];
  return new Map(rows.map((r) => {
    const ids = r.kind === 'direct' ? both.filter((m) => m.conversationId === r.id).map((m) => m.userId) : inside.get(r.id)!;
    const here = ids.flatMap((id) => people.get(id) ?? []).sort((a, b) => a.name.localeCompare(b.name));
    const others = here.filter((p) => p.id !== ctx.userId).map((p) => p.name).join(', ');
    const team = teamRows.find((t) => t.id === r.teamId);
    const name = r.kind === 'all' ? 'All Team' : (team?.name ?? (r.name || others || 'Only you'));
    return [r.id, { id: r.id, kind: r.kind, name, ownName: r.name, colour: team?.colour ?? null, people: here }];
  }));
}
const toRef = ({ id, name, kind }: ConversationRef): ConversationRef => ({ id, name, kind });

/** New messages from others in each conversation. Those from before this person joined are not new to them. */
async function unreadIn(ctx: Ctx, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const seen = sql`greatest(
    coalesce((select s.read_seq from ${conversationStates} s where s.conversation_id = ${messages.conversationId} and s.user_id = ${ctx.userId}), 0),
    coalesce((select j.seq from ${messages} j where j.conversation_id = ${messages.conversationId} and j.kind = 'joined' and j.author_id = ${ctx.userId}), 0))`;
  const rows = await ctx.db
    .select({ id: messages.conversationId, count: sql<number>`count(*)::int` })
    .from(messages)
    .where(and(inArray(messages.conversationId, ids), isNull(messages.parentId), eq(messages.kind, 'message'), ne(messages.authorId, ctx.userId), isNull(messages.deletedAt), sql`${messages.seq} > ${seen}`))
    .groupBy(messages.conversationId);
  return new Map(rows.map((r) => [r.id, r.count]));
}

async function presentConversations(ctx: Ctx, rows: ConversationRow[]): Promise<Conversation[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const described = await describe(ctx, rows);
  const states = await ctx.db.select().from(conversationStates).where(and(inArray(conversationStates.conversationId, ids), eq(conversationStates.userId, ctx.userId)));
  const newest = await ctx.db
    .selectDistinctOn([messages.conversationId])
    .from(messages)
    .where(and(inArray(messages.conversationId, ids), isNull(messages.parentId), isNull(messages.deletedAt)))
    .orderBy(messages.conversationId, desc(messages.seq));
  const last = await present(ctx, newest);
  const unread = await unreadIn(ctx, ids);
  const newestOf = (id: string) => newest.find((m) => m.conversationId === id);
  const begun = (r: ConversationRow) => (newestOf(r.id)?.createdAt ?? r.createdAt).getTime();
  return [...rows]
    .sort((x, y) => begun(y) - begun(x) || (newestOf(y.id)?.seq ?? 0) - (newestOf(x.id)?.seq ?? 0))
    .map((r) => ({
      ...described.get(r.id)!,
      last: last.find((m) => m.id === newestOf(r.id)?.id) ?? null,
      unread: unread.get(r.id) ?? 0,
      muted: states.find((s) => s.conversationId === r.id)?.muted ?? false,
    }));
}

export async function listConversations(ctx: Ctx): Promise<{ items: Conversation[] }> {
  await prepare(ctx);
  // One that was only opened shows to nobody else until something is said in it.
  const begun = or(ne(conversations.kind, 'direct'), eq(conversations.createdBy, ctx.userId), sql`exists (select 1 from ${messages} where ${messages.conversationId} = ${conversations.id})`);
  return { items: await presentConversations(ctx, await ctx.db.select().from(conversations).where(and(isIn(ctx), begun))) };
}

export async function getConversation(ctx: Ctx, id: string): Promise<Conversation> {
  return (await presentConversations(ctx, [await findConversation(ctx, id)]))[0]!;
}

/** Everyone else one can write to. */
export async function listPeople(ctx: Ctx): Promise<{ items: PersonRef[] }> {
  requirePermission(ctx, 'message.use');
  const refs = await personRefs(ctx, (await participants(ctx)).map((p) => p.userId));
  return { items: [...refs.values()].filter((p) => p.id !== ctx.userId).sort((a, b) => a.name.localeCompare(b.name)) };
}

async function requireParticipants(ctx: Ctx, field: string, ids: string[]) {
  const allowed = (await participants(ctx)).map((p) => p.userId);
  if (ids.some((id) => !allowed.includes(id) || id === ctx.userId)) throw invalid(field, 'Choose other people who can use messages here.');
}

async function tell(ctx: Ctx, conversation: ConversationRow, also: string[] = []) {
  const audience = (await peopleIn(ctx, [conversation])).get(conversation.id)!;
  publish(ctx, { type: 'messages_changed', subjectType: 'conversation', subjectId: conversation.id, audience: [...audience, ...also] });
}

const addMembers = (ctx: Ctx, conversationId: string, ids: string[]) =>
  ctx.db.insert(conversationMembers).values(ids.map((userId) => ({ organizationId: ctx.orgId, conversationId, userId }))).onConflictDoNothing();

export async function beginConversation(ctx: Ctx, { personIds, name }: z.output<typeof startConversation>): Promise<Conversation> {
  requirePermission(ctx, 'message.use');
  const id = await inTx(ctx, async (tx) => {
    await requireParticipants(tx, 'personIds', personIds);
    const ids = [tx.userId, ...personIds];
    const key = personIds.length === 1 && !name ? `direct:${[...ids].sort().join(':')}` : null;
    if (key) {
      const [existing] = await tx.db.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, tx.orgId), eq(conversations.key, key)));
      if (existing) return existing.id;
    }
    const [made] = await tx.db.insert(conversations).values({ organizationId: tx.orgId, kind: key ? 'direct' : 'group', key, name, createdBy: tx.userId, createdAt: tx.now() }).returning();
    await addMembers(tx, made!.id, ids);
    if (!key) {
      await welcome(tx, made!.id, ids.map((userId) => ({ userId, joinedAt: tx.now() })));
      await tell(tx, made!);
    }
    return made!.id;
  });
  return getConversation(ctx, id);
}

const onlyGroups = (row: ConversationRow, what: string) => {
  if (row.kind !== 'group') throw new AppError('invalid', `Only a group can be ${what}.`);
};

export async function changeConversation(ctx: Ctx, id: string, { name, addIds = [] }: z.output<typeof updateConversation>): Promise<Conversation> {
  await inTx(ctx, async (tx) => {
    const row = await findConversation(tx, id);
    onlyGroups(row, 'changed');
    if (name !== undefined) await tx.db.update(conversations).set({ name }).where(eq(conversations.id, id));
    if (addIds.length) {
      await requireParticipants(tx, 'addIds', addIds);
      await addMembers(tx, id, addIds);
      await welcome(tx, id, addIds.map((userId) => ({ userId, joinedAt: tx.now() })));
    }
    await tell(tx, row);
  });
  return getConversation(ctx, id);
}

export const leaveConversation = (ctx: Ctx, id: string): Promise<void> =>
  inTx(ctx, async (tx) => {
    const row = await findConversation(tx, id);
    onlyGroups(row, 'left');
    await tx.db.delete(conversationMembers).where(and(eq(conversationMembers.conversationId, id), eq(conversationMembers.userId, tx.userId)));
    await tell(tx, row, [tx.userId]);
  });

const onlyMe = (ctx: Ctx, subjectId: string) => publish(ctx, { type: 'read', subjectType: 'conversation', subjectId, audience: [ctx.userId] });

async function setState(ctx: Ctx, conversationId: string, set: { readSeq?: number; muted?: boolean }) {
  const update = {
    ...(set.muted === undefined ? {} : { muted: set.muted }),
    ...(set.readSeq === undefined ? {} : { readSeq: sql`greatest(${conversationStates.readSeq}, ${set.readSeq})` }),
  };
  await ctx.db
    .insert(conversationStates)
    .values({ organizationId: ctx.orgId, conversationId, userId: ctx.userId, ...set })
    .onConflictDoUpdate({ target: [conversationStates.conversationId, conversationStates.userId], set: update });
}

async function setThreadRead(ctx: Ctx, messageId: string, seq: number) {
  await ctx.db
    .insert(threadReads)
    .values({ organizationId: ctx.orgId, messageId, userId: ctx.userId, seq })
    .onConflictDoUpdate({ target: [threadReads.messageId, threadReads.userId], set: { seq: sql`greatest(${threadReads.seq}, ${seq})` } });
}

/** Never beyond what there is, so that nothing to come counts as seen. */
async function newestSeq(ctx: Ctx, where: SQL | undefined, seen = Infinity): Promise<number> {
  const [row] = await ctx.db.select({ seq: sql<number>`coalesce(max(${messages.seq}), 0)::int` }).from(messages).where(where);
  return Math.min(seen, row!.seq);
}

export async function muteForMe(ctx: Ctx, id: string, muted: boolean): Promise<void> {
  await findConversation(ctx, id);
  await setState(ctx, id, { muted });
  onlyMe(ctx, id);
}

export async function markRead(ctx: Ctx, id: string, seen?: number): Promise<void> {
  await findConversation(ctx, id);
  await setState(ctx, id, { readSeq: await newestSeq(ctx, and(eq(messages.conversationId, id), isNull(messages.parentId)), seen) });
  onlyMe(ctx, id);
  await readAbout(ctx, id);
}

/** Only what is in a conversation this person is in. Deleted ones are found too, as they can have replies. */
async function findMessage(ctx: Ctx, id: string): Promise<{ message: Row; conversation: ConversationRow }> {
  requirePermission(ctx, 'message.use');
  const [row] = await ctx.db
    .select({ message: messages, conversation: conversations })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(isIn(ctx), eq(messages.id, id)));
  if (!row) throw notFound();
  return row;
}

export async function readPage(ctx: Ctx, id: string, { limit, before, since }: z.output<typeof messagePage>): Promise<MessagePage> {
  await findConversation(ctx, id);
  const hasReplies = sql`exists (select 1 from ${messages} r where r.parent_id = ${messages}.id and r.deleted_at is null)`;
  const shown = and(eq(messages.conversationId, id), isNull(messages.parentId), or(isNull(messages.deletedAt), hasReplies));
  const most = since === undefined ? limit : MOST_SINCE;
  const rows = await ctx.db
    .select()
    .from(messages)
    .where(and(shown, before === undefined ? undefined : lt(messages.seq, before), since === undefined ? undefined : gte(messages.seq, since)))
    .orderBy(desc(messages.seq))
    .limit(most + 1);
  const items = rows.slice(0, most).reverse();
  const more = rows.length > most || (since !== undefined && (await ctx.db.$count(messages, and(shown, lt(messages.seq, since)))) > 0);
  return { items: await present(ctx, items), more };
}

/** A reply concerns those taking part in its thread; anything else everyone who has not muted the conversation. */
async function notifyOthers(ctx: Ctx, conversation: ConversationRow, m: Row, inside: string[]) {
  const thread = m.parentId ? await ctx.db.select().from(messages).where(or(eq(messages.id, m.parentId), and(eq(messages.parentId, m.parentId), isNull(messages.deletedAt)))) : null;
  const part = thread ? inside.filter((id) => thread.some((x) => x.authorId === id || x.mentions.includes(id))) : inside;
  const quiet = await ctx.db.select({ id: conversationStates.userId }).from(conversationStates).where(and(eq(conversationStates.conversationId, conversation.id), eq(conversationStates.muted, true)));
  // Without a name of its own it is called after the others in it, which differs for each person.
  const hasName = conversation.kind !== 'direct' && (conversation.kind !== 'group' || conversation.name);
  const title = hasName ? (await describe(ctx, [conversation])).get(conversation.id)!.name : '';
  const about = { subjectType: 'conversation' as const, subjectId: conversation.id, title, detail: m.body || 'Sent a file', sourceId: m.id, path: `/messages/${m.parentId ? `threads/${m.parentId}` : conversation.id}` };
  await notify(ctx, 'mentioned', about, m.mentions);
  await notify(ctx, 'message', about, part.filter((id) => !m.mentions.includes(id) && !quiet.some((q) => q.id === id)));
}

export async function postMessage(ctx: Ctx, conversationId: string, input: z.output<typeof sendMessage>): Promise<Message> {
  const row = await inTx(ctx, async (tx) => {
    const conversation = await findConversation(tx, conversationId);
    const inside = (await peopleIn(tx, [conversation])).get(conversationId)!;
    if (input.mentions.some((m) => !inside.includes(m))) throw invalid('mentions', 'You can only mention people who are in this conversation.');
    if (input.parentId) {
      const [parent] = await tx.db.select().from(messages).where(and(eq(messages.conversationId, conversationId), eq(messages.id, input.parentId)));
      if (!parent || parent.parentId || parent.kind !== 'message') throw invalid('parentId', 'This message cannot be replied to.');
    }
    const [made] = await tx.db
      .insert(messages)
      .values({ organizationId: tx.orgId, conversationId, authorId: tx.userId, body: input.body, mentions: input.mentions, parentId: input.parentId, createdAt: tx.now() })
      .returning();
    await linkFiles(tx, 'message', made!.id, { files: input.fileIds });
    // Whoever writes has read what came before.
    if (input.parentId) await setThreadRead(tx, input.parentId, made!.seq);
    else await setState(tx, conversationId, { readSeq: made!.seq });
    await tell(tx, conversation);
    await notifyOthers(tx, conversation, made!, inside);
    return made!;
  });
  return one(ctx, row);
}

const changeOwn = (ctx: Ctx, id: string, patch: Partial<Row>): Promise<Row> =>
  inTx(ctx, async (tx) => {
    const { message, conversation } = await findMessage(tx, id);
    if (message.deletedAt) throw notFound();
    if (message.authorId !== tx.userId || message.kind !== 'message') throw new AppError('forbidden', 'You can only change your own messages.');
    const [row] = await tx.db.update(messages).set(patch).where(eq(messages.id, id)).returning();
    await requote(tx, id, row!.deletedAt ? null : row!.body || 'Sent a file');
    await tell(tx, conversation);
    return row!;
  });

export const editMessage = async (ctx: Ctx, id: string, body: string): Promise<Message> => one(ctx, await changeOwn(ctx, id, { body, editedAt: ctx.now() }));

export async function removeMessage(ctx: Ctx, id: string): Promise<void> {
  await changeOwn(ctx, id, { deletedAt: ctx.now() });
}

export async function readThread(ctx: Ctx, id: string): Promise<Thread> {
  const { message, conversation } = await findMessage(ctx, id);
  if (message.parentId || message.kind !== 'message') throw notFound();
  const replies = await ctx.db.select().from(messages).where(and(eq(messages.parentId, id), isNull(messages.deletedAt))).orderBy(asc(messages.seq));
  if (message.deletedAt && !replies.length) throw notFound();
  const [parent, ...rest] = await present(ctx, [message, ...replies]);
  return { conversation: toRef((await describe(ctx, [conversation])).get(conversation.id)!), parent: parent!, replies: rest };
}

export async function markThreadRead(ctx: Ctx, id: string, seen?: number): Promise<void> {
  const { conversation } = await findMessage(ctx, id);
  await setThreadRead(ctx, id, await newestSeq(ctx, eq(messages.parentId, id), seen));
  onlyMe(ctx, conversation.id);
  await readAbout(ctx, conversation.id);
}

/** Threads this person started, wrote in or was mentioned in, with the latest reply first. */
function myThreads(ctx: Ctx) {
  const live = sql`r.parent_id = ${messages}.id and r.deleted_at is null`;
  const mine = sql`(${messages.authorId} = ${ctx.userId} or ${ctx.userId} = any(${messages.mentions})
    or exists (select 1 from ${messages} r where ${live} and (r.author_id = ${ctx.userId} or ${ctx.userId} = any(r.mentions))))`;
  const latest = sql<number>`(select max(r.seq)::int from ${messages} r where ${live})`;
  const unread = sql<number>`(select count(*)::int from ${messages} r where ${live} and r.author_id <> ${ctx.userId}
    and r.seq > coalesce((select t.seq from ${threadReads} t where t.message_id = ${messages}.id and t.user_id = ${ctx.userId}), 0))`;
  return ctx.db
    .select({ message: messages, conversation: conversations, unread })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(isIn(ctx), isNull(messages.parentId), eq(messages.kind, 'message'), mine, sql`${latest} is not null`))
    .orderBy(desc(latest))
    .limit(100);
}

export async function listThreads(ctx: Ctx): Promise<{ items: ThreadSummary[] }> {
  requirePermission(ctx, 'message.use');
  const rows = await myThreads(ctx);
  const shown = await present(ctx, rows.map((r) => r.message));
  const places = await describe(ctx, rows.map((r) => r.conversation));
  return { items: rows.map((r, i) => ({ message: shown[i]!, conversation: toRef(places.get(r.conversation.id)!), unread: r.unread })) };
}

export async function searchMessages(ctx: Ctx, q: string): Promise<{ items: FoundMessage[] }> {
  requirePermission(ctx, 'message.use');
  if (!q) return { items: [] };
  const rows = await ctx.db
    .select({ message: messages, conversation: conversations })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(readable(ctx), eq(messages.kind, 'message'), sql`${messages.body} ilike ${`%${escapeLike(q)}%`}`))
    .orderBy(desc(messages.seq))
    .limit(50);
  const shown = await present(ctx, rows.map((r) => r.message));
  const places = await describe(ctx, rows.map((r) => r.conversation));
  return { items: rows.map((r, i) => ({ ...shown[i]!, conversation: toRef(places.get(r.conversation.id)!) })) };
}

export async function countUnread(ctx: Ctx): Promise<number> {
  await prepare(ctx);
  const quiet = await ctx.db.select({ id: conversationStates.conversationId }).from(conversationStates).where(and(eq(conversationStates.userId, ctx.userId), eq(conversationStates.muted, true)));
  const isLoud = (id: string) => !quiet.some((q) => q.id === id);
  const open = await ctx.db.select({ id: conversations.id }).from(conversations).where(isIn(ctx));
  const inMain = await unreadIn(ctx, open.map((c) => c.id).filter(isLoud));
  const inThreads = (await myThreads(ctx)).filter((r) => isLoud(r.conversation.id)).map((r) => r.unread);
  return [...inMain.values(), ...inThreads].reduce((sum, n) => sum + n, 0);
}
