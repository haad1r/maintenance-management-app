import { z } from 'zod';
import { idList, longText, version, type FileRef, type RecordRef } from './common';
import type { PersonRef } from './people';
import { PRIORITIES, type Priority, type WorkOrderStatus } from './workorder';

export const REQUEST_STATUSES = ['pending', 'approved', 'declined'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const requestTitle = z.string().trim().min(1, 'Enter a title.').max(250);
const fields = {
  title: requestTitle,
  description: longText,
  priority: z.enum(PRIORITIES),
  locationId: z.uuid().nullable(),
  assetId: z.uuid().nullable(),
  pictures: idList,
  files: idList,
};
export const createRequest = z.object(fields).partial().required({ title: true });
export const updateRequest = z.object(fields).partial().extend({ version });
export const declineRequest = z.object({ reason: z.string().trim().min(1, 'Say why, so that the person who asked knows.').max(2000) });

/** What people who cannot open locations and assets may know about them when choosing one. */
export const choiceKind = z.object({ kind: z.enum(['location', 'asset']) });
export interface PlaceChoice {
  id: string;
  name: string;
  /** The names around it, from the outside in. */
  within: string;
}

export interface WorkRequest {
  id: string;
  number: number;
  title: string;
  description: string;
  priority: Priority;
  status: RequestStatus;
  location: RecordRef | null;
  asset: RecordRef | null;
  /** Whose portal it came through, or whose asset or location it is about. */
  customer: RecordRef | null;
  pictures: FileRef[];
  files: FileRef[];
  /** How to reach someone who asked without signing in. */
  contact: string;
  /** The public page it came through. */
  portal: RecordRef | null;
  /** What asked, when nobody did. */
  automation: RecordRef | null;
  declineReason: string | null;
  decidedBy: PersonRef | null;
  decidedAt: string | Date | null;
  /** Only its number and status, for people who cannot open it. */
  workOrder: { id: string; number: number; status: WorkOrderStatus; deleted: boolean } | null;
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
