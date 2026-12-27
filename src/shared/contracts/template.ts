import { z } from 'zod';
import { CAN_REQUIRE, TEMPLATE_FIELDS, type TemplateField } from '../template';
import { idList, longText, recordName, version, type FileRef, type RecordRef } from './common';
import { plannedPartList, type PlannedPart } from './part';
import type { PersonRef, TeamRef } from './people';
import { PRIORITIES, WORK_TYPES, type Priority, type WorkType } from './workorder';

const unique = <T>(list: T[]) => [...new Set(list)];
const fields = {
  /** Also the title of work orders made from it. */
  name: recordName,
  description: longText,
  estimatedMinutes: z.number('Enter a time such as 1h 30m.').int().min(0).max(1_000_000).nullable(),
  workType: z.enum(WORK_TYPES),
  priority: z.enum(PRIORITIES),
  procedureId: z.uuid().nullable(),
  locationId: z.uuid().nullable(),
  assetId: z.uuid().nullable(),
  assigneeIds: idList,
  teamIds: idList,
  categoryIds: idList,
  vendorIds: idList,
  parts: plannedPartList,
  /** Teams it is meant for, which helps to find it. */
  relevantTeamIds: idList,
  pictures: idList,
  files: idList,
  hidden: z.array(z.enum(TEMPLATE_FIELDS)).transform(unique),
  required: z.array(z.enum(TEMPLATE_FIELDS).refine((f) => CAN_REQUIRE.includes(f), 'This cannot be required.')).transform(unique),
};
export const createTemplate = z.object(fields).partial().required({ name: true });
export const updateTemplate = z.object(fields).partial().extend({ version });

export interface Template {
  id: string;
  name: string;
  description: string;
  estimatedMinutes: number | null;
  workType: WorkType;
  priority: Priority;
  procedure: RecordRef | null;
  location: RecordRef | null;
  asset: RecordRef | null;
  assignees: PersonRef[];
  teams: TeamRef[];
  categories: (RecordRef & { icon: string; colour: string })[];
  vendors: RecordRef[];
  parts: PlannedPart[];
  relevantTeams: TeamRef[];
  pictures: FileRef[];
  files: FileRef[];
  hidden: TemplateField[];
  required: TemplateField[];
  createdBy: PersonRef | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
