import { extname } from 'node:path';
import type { Readable } from 'node:stream';
import { and, asc, eq, inArray, or } from 'drizzle-orm';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import type { FileRef } from '../../../shared/contracts/common';
import { ENTITIES } from '../../../shared/permissions';
import { scoped, type Ctx } from '../../core/context';
import { can } from '../../core/permissions';
import { AppError } from '../../core/errors';
import { invalid, notFound } from '../../core/records';
import type { Storage } from '../../core/storage';
import type { Changes, SubjectType } from '../../db/schema/activity';
import { procedureAnswers } from '../../db/schema/answers';
import { comments } from '../../db/schema/comments';
import { fileLinks, files } from '../../db/schema/files';
import { procedures } from '../../db/schema/procedures';
import { purchaseOrders } from '../../db/schema/purchaseorders';
import { requests } from '../../db/schema/requests';
import { workorders } from '../../db/schema/workorders';
import { canReadAny } from '../messages/access';

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const DOCUMENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const TEXT_TYPES: Record<string, string> = { '.csv': 'text/csv', '.txt': 'text/plain' };

type Row = typeof files.$inferSelect;

export const toFileRef = (f: Row): FileRef => ({
  id: f.id,
  name: f.name,
  type: f.type,
  size: f.size,
  url: `/api/v1/files/${f.id}`,
  thumbnailUrl: f.hasThumbnail ? `/api/v1/files/${f.id}/thumbnail` : null,
});

const refuse = () => new AppError('invalid', 'This file cannot be used. Choose a picture, PDF, Word, Excel, CSV or text file.');

/** Decides the type from the contents; the name only has to agree. */
async function detectType(name: string, data: Buffer): Promise<string> {
  const extension = extname(name).toLowerCase();
  const found = (await fileTypeFromBuffer(data))?.mime;
  if (found && IMAGE_TYPES.includes(found) && IMAGE_EXTENSIONS.includes(extension)) return found;
  if (found && DOCUMENT_TYPES[extension] === found) return found;
  if (!found && data.length > 0 && TEXT_TYPES[extension] && !data.includes(0)) return TEXT_TYPES[extension];
  throw refuse();
}

/** Larger than this, a picture is made smaller: still sharp enough to read a label, and a tenth of the room. */
const WIDEST = 2048;
const ENDINGS: Record<string, string[]> = { 'image/jpeg': ['.jpg', '.jpeg'], 'image/webp': ['.webp'] };
const HEAVIEST = 1024 * 1024;

/** Re-encoding drops everything but the picture itself, including where it was taken. Photos from phones are made smaller. */
async function cleanImage(data: Buffer, type: string) {
  const options = { limitInputPixels: 64_000_000 };
  try {
    let picture = await sharp(data, { ...options, animated: true }).autoOrient().toBuffer();
    let shrunk = false;
    const { width = 0, height = 0, pages = 1, hasAlpha } = await sharp(picture, options).metadata();
    // Small ones, such as logos, stay as they are, and so do moving pictures.
    if (pages === 1 && (picture.length > HEAVIEST || Math.max(width, height) > WIDEST)) {
      const smaller = sharp(picture, options).resize(WIDEST, WIDEST, { fit: 'inside', withoutEnlargement: true });
      // A picture with see-through parts, such as a screenshot, keeps them.
      const made = hasAlpha ? { data: await smaller.webp({ quality: 85 }).toBuffer(), type: 'image/webp' } : { data: await smaller.jpeg({ quality: 80, mozjpeg: true }).toBuffer(), type: 'image/jpeg' };
      if (made.data.length < picture.length) {
        picture = made.data;
        type = made.type;
        shrunk = true;
      }
    }
    const thumbnail = await sharp(picture, options).resize(320, 320, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
    return { picture, type, thumbnail, shrunk };
  } catch {
    throw new AppError('invalid', 'This picture could not be read. It may be damaged or too large.');
  }
}

export async function saveFile(ctx: Ctx, storage: Storage, name: string, data: Buffer, source: { portalId?: string; shareId?: string } = {}): Promise<FileRef> {
  const found = await detectType(name, data);
  const id = crypto.randomUUID();
  const image = IMAGE_TYPES.includes(found) ? await cleanImage(data, found) : null;
  const contents = image?.picture ?? data;
  const type = image?.type ?? found;
  // The name says what it has become, so that it opens with the right program once downloaded.
  if (image?.shrunk && !(ENDINGS[type] ?? []).includes(extname(name).toLowerCase())) name = name.replace(/\.[^.]*$/, '') + ENDINGS[type]![0];
  await storage.put(id, contents, type);
  if (image) await storage.put(`${id}-thumb`, image.thumbnail, 'image/webp');
  const [row] = await ctx.db
    .insert(files)
    .values({ id, organizationId: ctx.orgId, name: name.slice(-200), type, size: contents.length, hasThumbnail: !!image, uploadedBy: ctx.userId || null, ...source, createdAt: ctx.now() })
    .returning();
  return toFileRef(row!);
}

/** A file is as visible as the records it is on. One that is on none yet was just uploaded. */
async function maySee(ctx: Ctx, fileId: string): Promise<boolean> {
  const links = await ctx.db.select().from(fileLinks).where(and(eq(fileLinks.organizationId, ctx.orgId), eq(fileLinks.fileId, fileId)));
  if (!links.length) return true;
  const on = (type: Subject) => links.filter((l) => l.subjectType === type).map((l) => l.subjectId);
  const open = ENTITIES.filter((e) => e !== 'workorder' && e !== 'request' && e !== 'procedure' && e !== 'purchaseorder');
  if (open.some((e) => on(e).length && can(ctx, `${e}.view`))) return true;
  if (can(ctx, 'request.view') && (await ctx.db.$count(requests, and(scoped(ctx, requests), inArray(requests.id, on('request')))))) return true;
  if (await ctx.db.$count(purchaseOrders, and(scoped(ctx, purchaseOrders), inArray(purchaseOrders.id, on('purchaseorder'))))) return true;
  if (can(ctx, 'procedure.view')) {
    if (on('procedure_version').length) return true;
    if (await ctx.db.$count(procedures, and(scoped(ctx, procedures), inArray(procedures.id, on('procedure'))))) return true;
  }
  if (await canReadAny(ctx, on('message'))) return true;
  if (!can(ctx, 'workorder.view')) return false;
  const onComments = ctx.db.select({ id: comments.workorderId }).from(comments).where(and(scoped(ctx, comments), inArray(comments.id, on('comment'))));
  const onAnswers = ctx.db.select({ id: procedureAnswers.workorderId }).from(procedureAnswers).where(and(eq(procedureAnswers.organizationId, ctx.orgId), inArray(procedureAnswers.id, on('answer'))));
  const here = or(inArray(workorders.id, on('workorder')), inArray(workorders.id, onComments), inArray(workorders.id, onAnswers), inArray(workorders.procedureVersionId, on('procedure_version')));
  return (await ctx.db.$count(workorders, and(scoped(ctx, workorders), here))) > 0;
}

export async function openFile(ctx: Ctx, storage: Storage, id: string, thumbnail: boolean) {
  if (!(await maySee(ctx, id))) throw notFound();
  return openStored(ctx, storage, id, thumbnail);
}

/** For callers that have checked that this file may be seen. */
export async function openStored(ctx: Ctx, storage: Storage, id: string, thumbnail: boolean): Promise<{ stream: Readable; type: string; name: string }> {
  const [row] = await ctx.db.select().from(files).where(and(eq(files.organizationId, ctx.orgId), eq(files.id, id)));
  if (!row || (thumbnail && !row.hasThumbnail)) throw notFound();
  return thumbnail
    ? { stream: await storage.read(`${id}-thumb`), type: 'image/webp', name: row.name }
    : { stream: await storage.read(id), type: row.type, name: row.name };
}

/** Checks the files exist here, and that pictures are pictures. */
export async function requireFiles(ctx: Ctx, field: string, ids: string[], onlyPictures: boolean): Promise<void> {
  if (!ids.length) return;
  const rows = await ctx.db.select().from(files).where(and(eq(files.organizationId, ctx.orgId), inArray(files.id, ids)));
  if (rows.length !== new Set(ids).size) throw invalid(field, 'A file was not found. Please add it again.');
  if (onlyPictures && rows.some((r) => !r.hasThumbnail)) throw invalid(field, 'Choose pictures only.');
}

type Subject = SubjectType | 'comment' | 'procedure_version' | 'answer' | 'message';
type FileLists = { pictures: FileRef[]; files: FileRef[] };

export async function filesOf(ctx: Ctx, subjectType: Subject, ids: string[]): Promise<Map<string, FileLists>> {
  const result = new Map<string, FileLists>(ids.map((id) => [id, { pictures: [], files: [] }]));
  if (!ids.length) return result;
  const rows = await ctx.db
    .select({ link: fileLinks, file: files })
    .from(fileLinks)
    .innerJoin(files, eq(files.id, fileLinks.fileId))
    .where(and(eq(fileLinks.organizationId, ctx.orgId), eq(fileLinks.subjectType, subjectType), inArray(fileLinks.subjectId, ids)))
    .orderBy(asc(fileLinks.position));
  for (const { link, file } of rows) result.get(link.subjectId)![link.kind === 'picture' ? 'pictures' : 'files'].push(toFileRef(file));
  return result;
}

/** Replaces whichever of the two lists is given, and says what changed. */
export async function linkFiles(
  ctx: Ctx,
  subjectType: Subject,
  subjectId: string,
  lists: { pictures?: string[] | undefined; files?: string[] | undefined },
): Promise<Changes> {
  const changes: Changes = {};
  const current = (await filesOf(ctx, subjectType, [subjectId])).get(subjectId)!;
  for (const [field, kind] of [['pictures', 'picture'], ['files', 'file']] as const) {
    const ids = lists[field];
    if (!ids || JSON.stringify(ids) === JSON.stringify(current[field].map((f) => f.id))) continue;
    const here = [...current.pictures, ...current.files].map((f) => f.id);
    for (const id of ids) {
      // Being on this record would open it to everyone who sees the record.
      if (!here.includes(id) && !(await maySee(ctx, id))) throw invalid(field, 'A file was not found. Please add it again.');
    }
    await requireFiles(ctx, field, ids, kind === 'picture');
    await ctx.db.delete(fileLinks).where(and(eq(fileLinks.organizationId, ctx.orgId), eq(fileLinks.subjectId, subjectId), eq(fileLinks.kind, kind)));
    if (ids.length) {
      await ctx.db.insert(fileLinks).values(ids.map((fileId, position) => ({ organizationId: ctx.orgId, subjectType, subjectId, fileId, kind, position })));
    }
    const after = (await filesOf(ctx, subjectType, [subjectId])).get(subjectId)!;
    changes[field] = { from: current[field].map((f) => f.name), to: after[field].map((f) => f.name) };
  }
  return changes;
}
