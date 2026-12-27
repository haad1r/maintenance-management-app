import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { updateProfile } from '../../../shared/contracts/people';
import { recordActivity } from '../../core/activity';
import { inTx, type Ctx } from '../../core/context';
import { diff } from '../../core/records';
import { users } from '../../db/schema/auth';
import { requireFiles } from '../files/service';

export async function updateOwnProfile(ctx: Ctx, { pictureId, ...rest }: z.output<typeof updateProfile>): Promise<void> {
  await inTx(ctx, async (tx) => {
    const [before] = await tx.db.select().from(users).where(eq(users.id, tx.userId)).for('update');
    const patch = { ...rest, ...(pictureId === undefined ? {} : { image: pictureId }) };
    const changes = diff(before!, patch);
    if (Object.keys(changes).length === 0) return;
    if (pictureId && pictureId !== before!.image) await requireFiles(tx, 'pictureId', [pictureId], true);
    await tx.db.update(users).set({ ...patch, updatedAt: tx.now() }).where(eq(users.id, tx.userId));
    await recordActivity(tx, { subjectType: 'membership', subjectId: tx.membershipId, verb: 'profile_updated', changes });
  });
}
