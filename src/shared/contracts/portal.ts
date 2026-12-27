import { z } from 'zod';
import { idList, recordName, version, type RecordRef } from './common';
import { requestTitle } from './request';

export const PORTAL_FIELDS = ['location', 'asset', 'description', 'contact', 'pictures', 'files'] as const;
export type PortalField = (typeof PORTAL_FIELDS)[number];

const field = z.object({ shown: z.boolean(), required: z.boolean() }).transform((f) => ({ shown: f.shown, required: f.shown && f.required }));
const portalFields = z.object({ location: field, asset: field, description: field, contact: field, pictures: field, files: field });
export type PortalFields = z.output<typeof portalFields>;

const on = { shown: true, required: false };
const off = { shown: false, required: false };
/** What a new portal asks for. */
export const USUAL_FIELDS: PortalFields = { location: on, asset: off, description: on, contact: { shown: true, required: true }, pictures: on, files: off };

const fields = {
  name: recordName,
  welcome: z.string().trim().max(2000),
  enabled: z.boolean(),
  fields: portalFields,
  /** The only place this portal is for; null lets people choose from all. */
  locationId: z.uuid('Choose a location.').nullable(),
  /** Offers only this customer's places. */
  customerId: z.uuid().nullable(),
  contactEmailOnly: z.boolean(),
  emailUpdates: z.boolean(),
  supportContact: z.string().trim().max(200),
};
export const createPortal = z.object(fields).partial().required({ name: true, fields: true });
export const updatePortal = z.object(fields).partial().extend({ version });

export interface Portal {
  id: string;
  name: string;
  welcome: string;
  enabled: boolean;
  fields: PortalFields;
  location: RecordRef | null;
  customer: RecordRef | null;
  contactEmailOnly: boolean;
  emailUpdates: boolean;
  supportContact: string;
  /** The secret part of its address. */
  token: string;
  createdAt: string | Date;
  updatedAt: string | Date;
  version: number;
}
export const portalPath = (token: string) => `/portal/${token}`;

/** All that someone with the link learns. */
export interface PublicPortal {
  name: string;
  welcome: string;
  organization: string;
  colour: string | null;
  hasLogo: boolean;
  fields: PortalFields;
  contactEmailOnly: boolean;
  location: { id: string; name: string } | null;
  emailUpdates: boolean;
  supportContact: string;
}

export const isEmail = (text: string) => z.email().safeParse(text).success;

const someFiles = idList.refine((ids) => ids.length <= 10, 'Add up to 10.').default([]);
export const publicRequest = z.object({
  title: requestTitle,
  description: z.string().trim().max(10_000).default(''),
  contact: z.string().trim().max(200).default(''),
  locationId: z.uuid().nullable().default(null),
  assetId: z.uuid().nullable().default(null),
  pictures: someFiles,
  files: someFiles,
  wantsUpdates: z.boolean().default(false),
  /** Hidden from people; only programs fill it in. */
  website: z.string().default(''),
});
export type PublicRequestInput = z.output<typeof publicRequest>;

const INPUT: Record<PortalField, keyof PublicRequestInput> = { location: 'locationId', asset: 'assetId', description: 'description', contact: 'contact', pictures: 'pictures', files: 'files' };

/** What one portal asks for, checked on the form and again by the server. */
export function portalErrors(portal: Pick<PublicPortal, 'fields' | 'location' | 'contactEmailOnly' | 'emailUpdates'>, input: PublicRequestInput): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const name of PORTAL_FIELDS) {
    const key = INPUT[name];
    const value = input[key];
    const given = Array.isArray(value) ? value.length > 0 : !!value;
    const { shown, required } = portal.fields[name];
    if (given && !shown) errors[key] = 'This form does not ask for this.';
    if (!given && required) errors[key] = 'This is required.';
  }
  if (portal.location && input.locationId !== portal.location.id) errors.locationId = 'This form is for another location.';
  if (input.contact && portal.contactEmailOnly && !isEmail(input.contact)) errors.contact ??= 'Enter an email address.';
  if (input.wantsUpdates) {
    if (!portal.emailUpdates) errors.wantsUpdates = 'This form does not send updates.';
    else if (!isEmail(input.contact)) errors.contact = 'Enter an email address to get updates.';
  }
  return errors;
}

export interface PublicFile {
  id: string;
  name: string;
}
