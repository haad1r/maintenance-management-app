import { z } from 'zod';
import { type Item, procedureItems } from '../procedure';
import { idList, longText, recordName, version, type FileRef, type RecordRef } from './common';
import type { PersonRef } from './people';

const fields = {
  name: recordName,
  description: longText,
  items: procedureItems,
  /** Whether answers earn points. */
  scoring: z.boolean(),
  /** Out of a hundred. A lower score offers a corrective work order. */
  goal: z.number().int().min(1).max(100).nullable(),
  categoryIds: idList,
  teamIds: idList,
  locationIds: idList,
  assetIds: idList,
};
/** A draft may be incomplete. Saving one that is already published always publishes again. */
const publish = z.boolean().default(false);
export const createProcedure = z.object(fields).partial().required({ name: true }).extend({ publish });
export const updateProcedure = z.object(fields).partial().extend({ publish, version });

/** The names behind the ids inside a procedure's items. */
export interface Named {
  files: FileRef[];
  people: PersonRef[];
  teams: RecordRef[];
  meters: NamedMeter[];
}
export type NamedMeter = RecordRef & { unit: string };
export interface Procedure extends Named {
  id: string;
  name: string;
  description: string;
  items: Item[];
  fieldCount: number;
  scoring: boolean;
  goal: number | null;
  /** Null while it is a draft, which only its author sees. */
  publishedVersion: number | null;
  categories: (RecordRef & { icon: string; colour: string })[];
  /** Teams in charge of it. */
  inCharge: RecordRef[];
  locations: RecordRef[];
  assets: RecordRef[];
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
export interface ProcedureVersion extends Named {
  number: number;
  items: Item[];
  publishedBy: PersonRef | null;
  publishedAt: string | Date;
}
