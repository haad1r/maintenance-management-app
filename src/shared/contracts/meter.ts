import { z } from 'zod';
import { meterValue, period, type Period } from '../meters';
import { idList, longText, recordName, version, type FileRef, type RecordRef } from './common';
import type { PersonRef } from './people';

const fields = {
  name: recordName,
  description: longText,
  unit: z.string('Enter what it measures in.').trim().min(1, 'Enter what it measures in.').max(30, 'Use 30 characters or fewer.'),
  assetId: z.uuid().nullable(),
  locationId: z.uuid().nullable(),
  frequency: period.nullable(),
  pictures: idList,
  files: idList,
};
export const createMeter = z.object(fields).partial().required({ name: true, unit: true });
export const updateMeter = z.object(fields).partial().extend({ version });

const note = z.string().trim().max(500, 'Use 500 characters or fewer.');
const at = z.iso.datetime({ offset: true, message: 'Enter a valid date and time.' }).transform((s) => new Date(s));
/** Taken now unless it says otherwise. */
export const addReading = z.object({ value: meterValue, note: note.default(''), at: at.optional() });
export const updateReading = z.object({ value: meterValue, note, at }).partial();

export interface Reading {
  id: string;
  value: number;
  /** When it was taken. */
  at: string | Date;
  note: string;
  by: PersonRef | null;
  /** The work order it was recorded on, when this person may see that. */
  workOrder: { id: string; number: number } | null;
  /** It is an answer in a procedure, and changes with that. */
  answer: boolean;
}
export interface Meter {
  id: string;
  name: string;
  description: string;
  unit: string;
  asset: RecordRef | null;
  location: RecordRef | null;
  /** How often someone should read it. */
  frequency: Period | null;
  last: { value: number; at: string | Date } | null;
  nextDue: string | null;
  overdue: boolean;
  pictures: FileRef[];
  files: FileRef[];
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
