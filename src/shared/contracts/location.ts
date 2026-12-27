import { z } from 'zod';
import { code, idList, longText, recordName, version, type FileRef, type RecordRef } from './common';
import type { PersonRef, TeamRef } from './people';

const fields = {
  name: recordName,
  address: z.string().trim().max(500),
  description: longText,
  code,
  parentId: z.uuid().nullable(),
  teamIds: idList,
  vendorIds: idList,
  customerId: z.uuid().nullable(),
  pictures: idList,
  files: idList,
};
export const createLocation = z.object(fields).partial().required({ name: true });
export const updateLocation = z.object(fields).partial().extend({ version });

export interface Location {
  id: string;
  name: string;
  address: string;
  description: string;
  code: string | null;
  parent: RecordRef | null;
  /** From the top location down to the parent. */
  path: RecordRef[];
  childCount: number;
  teams: TeamRef[];
  vendors: RecordRef[];
  customer: RecordRef | null;
  pictures: FileRef[];
  files: FileRef[];
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
