import { Camera, ChevronDown, MapPin, Network, Paperclip } from 'lucide-react';
import type { SetStateAction } from 'react';
import type { FileRef } from '@shared/contracts/common';
import type { PublicPortal } from '@shared/contracts/portal';
import { Checkbox, Input, TextArea } from '../../ui/controls';
import { FilePicker } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { placeSource, type PickItem } from '../../ui/pickers/sources';

export interface PortalValues {
  title: string;
  location: PickItem[];
  asset: PickItem[];
  description: string;
  contact: string;
  wantsUpdates: boolean;
  pictures: FileRef[];
  files: FileRef[];
}
export const emptyRequest: PortalValues = { title: '', location: [], asset: [], description: '', contact: '', wantsUpdates: false, pictures: [], files: [] };

const Name = ({ label, required }: { label: string; required: boolean }) => (
  <span className="font-semibold">{label}{required && <span className="font-normal text-muted"> (Required)</span>}</span>
);

interface Props {
  portal: PublicPortal;
  values: PortalValues;
  errors?: Record<string, string>;
  set?: <K extends keyof PortalValues>(field: K, value: SetStateAction<PortalValues[K]>) => void;
  /** Left out for a preview, where nothing can be filled in. */
  token?: string;
}

/** The questions of a portal, in the order people see them. */
export function PortalFields({ portal: { fields, location, contactEmailOnly, emailUpdates }, values: v, errors: e = {}, set = () => {}, token }: Props) {
  const url = `/public/portals/${token}`;
  const preview = token === undefined;
  const still = 'flex items-center rounded bg-hover px-3 text-faint';
  const place = (kind: 'location' | 'asset', label: string) =>
    fields[kind].shown && (preview ? (
      <div className="flex flex-col gap-1.5"><Name label={label} required={fields[kind].required} /><div className={`${still} h-10 justify-between`}>Select {label}<ChevronDown size={16} aria-hidden /></div></div>
    ) : (
      <RecordPicker label={label} mustChoose={fields[kind].required} placeholder={`Select ${label}`} source={placeSource(`${url}/choices/${kind}`, kind === 'location' ? MapPin : Network)} value={v[kind]} onChange={(x) => set(kind, x)} error={e[`${kind}Id`]} />
    ));
  const attach = (kind: 'pictures' | 'files', label: string) => {
    const Icon = kind === 'pictures' ? Camera : Paperclip;
    return fields[kind].shown && (preview ? (
      <div className="flex flex-col gap-1.5"><Name label={label} required={fields[kind].required} /><div className={`${still} h-22 justify-center gap-2`}><Icon size={18} aria-hidden />{kind === 'pictures' ? 'Add or drag pictures' : 'Attach or drag files'}</div></div>
    ) : (
      <FilePicker label={label} kind={kind} mustAdd={fields[kind].required} uploadTo={`${url}/files`} value={v[kind]} onChange={(x) => set(kind, x)} error={e[kind]} />
    ));
  };
  return (
    <>
      <Input label="Request Title" required disabled={preview} placeholder="What needs attention?" value={v.title} onChange={(x) => set('title', x)} error={e.title} />
      {location && fields.location.shown ? (
        <p className="flex flex-col gap-1.5"><span className="font-semibold">Location</span><span className="flex items-center gap-2"><MapPin size={16} className="shrink-0 text-muted" aria-hidden /><span>{location.name}</span></span></p>
      ) : place('location', 'Location')}
      {place('asset', 'Asset')}
      {fields.description.shown && <TextArea label="Description" required={fields.description.required} disabled={preview} placeholder="Add a description" value={v.description} onChange={(x) => set('description', x)} error={e.description} />}
      {fields.contact.shown && (
        <div className="flex flex-col gap-3">
          <Input label={contactEmailOnly ? 'Email' : 'Contact Information'} required={fields.contact.required} disabled={preview} {...(contactEmailOnly ? { type: 'email', autoComplete: 'email' } : {})}
            placeholder={contactEmailOnly ? 'name@example.com' : 'Name, and a phone number or email'} value={v.contact} onChange={(x) => set('contact', x)} error={e.contact} />
          {emailUpdates && <Checkbox label="Email me about this request" disabled={preview} checked={v.wantsUpdates} onChange={(x) => set('wantsUpdates', x)} />}
        </div>
      )}
      {attach('pictures', 'Pictures')}
      {attach('files', 'Files')}
    </>
  );
}
