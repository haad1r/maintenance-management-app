import { z } from 'zod';
import type { RecordRef } from './common';

export const lookupCode = z.object({ code: z.string().trim().min(1).max(80) });
/** What a scanned code belongs to. */
export interface FoundCode {
  type: 'location' | 'asset' | 'part';
  id: string;
  name: string;
  /** Where an asset is. */
  location: RecordRef | null;
}
