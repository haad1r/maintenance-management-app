/** Parts of a work order that a template can fill in, hide or ask for. */
export const TEMPLATE_FIELDS = ['pictures', 'description', 'estimatedTime', 'procedure', 'location', 'asset', 'assigned', 'workType', 'priority', 'files', 'categories', 'vendors', 'parts'] as const;
export type TemplateField = (typeof TEMPLATE_FIELDS)[number];
/** A work type is always chosen, and an estimate cannot be asked for. */
export const CAN_REQUIRE: readonly TemplateField[] = TEMPLATE_FIELDS.filter((f) => f !== 'estimatedTime' && f !== 'workType');

/** The same names in a template and in a work order. */
export interface TemplateInput {
  description?: string | undefined;
  priority?: string | undefined;
  procedureId?: string | null | undefined;
  locationId?: string | null | undefined;
  assetId?: string | null | undefined;
  assigneeIds?: string[] | undefined;
  teamIds?: string[] | undefined;
  categoryIds?: string[] | undefined;
  vendorIds?: string[] | undefined;
  parts?: { partId: string }[] | undefined;
  pictures?: string[] | undefined;
  files?: string[] | undefined;
}
/** Where a message about each one belongs, and whether it is still empty. */
const PARTS: Partial<Record<TemplateField, [path: keyof TemplateInput, isEmpty: (v: TemplateInput) => boolean]>> = {
  pictures: ['pictures', (v) => !v.pictures?.length],
  description: ['description', (v) => !v.description?.trim()],
  procedure: ['procedureId', (v) => !v.procedureId],
  location: ['locationId', (v) => !v.locationId],
  asset: ['assetId', (v) => !v.assetId],
  assigned: ['assigneeIds', (v) => !v.assigneeIds?.length && !v.teamIds?.length],
  priority: ['priority', (v) => !v.priority || v.priority === 'none'],
  files: ['files', (v) => !v.files?.length],
  categories: ['categoryIds', (v) => !v.categoryIds?.length],
  vendors: ['vendorIds', (v) => !v.vendorIds?.length],
  parts: ['parts', (v) => !v.parts?.length],
};
export const isEmptyField = (field: TemplateField, input: TemplateInput): boolean => PARTS[field]?.[1](input) ?? false;

/** Messages by input name, for those of `fields` that are empty. */
export const emptyFields = (fields: readonly TemplateField[], input: TemplateInput, message: string): Record<string, string> =>
  Object.fromEntries(fields.filter((f) => isEmptyField(f, input)).map((f) => [PARTS[f]![0], message]));
