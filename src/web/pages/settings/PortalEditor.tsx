import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppWindow, ChevronDown, ChevronLeft, ChevronUp, SquarePen, TriangleAlert } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { createPortal, type Portal, type PortalField, USUAL_FIELDS } from '@shared/contracts/portal';
import { api, refresh, useMe } from '../../api';
import { Button, Checkbox, IconButton, Input, TextArea, Toggle } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { DiscardDialog, SaveNotices } from '../../ui/form/RecordForm';
import { TitleInput } from '../../ui/form/TitleInput';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { customerSource, locationSource, refItem } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { emptyRequest, PortalFields } from '../portal/PortalFields';

const valuesOf = (p?: Portal) => ({
  name: p?.name ?? '',
  welcome: p?.welcome ?? '',
  fields: p?.fields ?? USUAL_FIELDS,
  onlyOne: !!p?.location,
  location: p?.location ? [refItem(p.location)] : [],
  customer: p?.customer ? [refItem(p.customer)] : [],
  contactEmailOnly: p?.contactEmailOnly ?? false,
  emailUpdates: p?.emailUpdates ?? true,
  supportContact: p?.supportContact ?? '',
});

const Warning = ({ children }: { children: ReactNode }) => (
  <p className="flex gap-3 rounded bg-warn-tint p-3"><TriangleAlert size={18} className="mt-0.5 shrink-0 text-warn" aria-hidden /><span>{children}</span></p>
);

function Radio({ label, checked, onSelect, group }: { label: string; checked: boolean; onSelect(): void; group: string }) {
  return <label className="flex w-fit cursor-pointer items-center gap-3"><input type="radio" name={group} checked={checked} onChange={onSelect} className="size-4 accent-primary" />{label}</label>;
}

/** One question of the form: whether it is asked, whether it must be answered, and its options. */
function Card({ label, value, onChange, children }: { label: string; value: { shown: boolean; required: boolean }; onChange?: (v: { shown: boolean; required: boolean }) => void; children?: ReactNode }) {
  const [open, setOpen] = useState(true);
  const opened = open && value.shown;
  return (
    <section aria-label={label} className="rounded border border-line">
      <div className="flex h-12 items-center gap-3 px-3">
        <Toggle label={label} checked={value.shown} disabled={!onChange} onChange={(shown) => onChange?.({ shown, required: shown && value.required })} />
        <span className="flex-1 font-semibold">{label}</span>
        <span className="flex items-center gap-2"><Checkbox hideLabel label={`${label} is required`} checked={value.required} disabled={!onChange || !value.shown} onChange={(required) => onChange?.({ ...value, required })} /><span aria-hidden className={value.shown && onChange ? '' : 'text-faint'}>Required</span></span>
        <span className="w-8">{children && value.shown && <IconButton label={`Options for ${label}`} aria-expanded={opened} onClick={() => setOpen(!open)}>{opened ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}</IconButton>}</span>
      </div>
      {children && opened && <div className="flex flex-col gap-4 border-t border-line p-4">{children}</div>}
    </section>
  );
}

function Editor({ portal }: { portal?: Portal }) {
  const { organization } = useMe();
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const group = useId();
  const body = useRef<HTMLFormElement>(null);
  const [welcoming, setWelcoming] = useState(!!portal?.welcome);
  const form = useRecordForm({
    start: valuesOf(portal),
    version: portal?.version,
    labels: { name: 'Portal Name', welcome: 'Welcome Text', fields: 'Form Fields', location: 'Location', customer: 'Customer', contactEmailOnly: 'Contact Information', emailUpdates: 'Email Updates', supportContact: 'Support Contact' },
    toInput: ({ onlyOne, location, customer, ...v }) => ({ ...v, customerId: customer[0]?.id ?? null, locationId: v.fields.location.shown && onlyOne ? (location[0]?.id ?? '') : null }),
    schema: createPortal,
    save: (input) => api<Portal>(portal ? `/portals/${portal.id}` : '/portals', { method: portal ? 'PATCH' : 'POST', body: input }),
    latest: async () => {
      const p = await api<Portal>(`/portals/${portal!.id}`);
      return { values: valuesOf(p), version: p.version };
    },
    onSaved: () => {
      refresh(client, 'portal');
      toast(portal ? 'Portal saved' : 'Portal created');
      void navigate('/settings/portals');
    },
  });
  useEffect(() => {
    if (form.failures) body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [form.failures]);
  const { values: v, set, errors: e } = form;
  const field = (name: PortalField) => ({ value: v.fields[name], onChange: (x: { shown: boolean; required: boolean }) => set('fields', (all) => ({ ...all, [name]: x })) });
  const title = portal ? 'Edit Portal' : 'New Portal';
  const place = v.onlyOne ? v.location[0] : undefined;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-[73px] shrink-0 items-center gap-3 border-b border-line px-4 max-md:px-2">
        <IconButton label="Back" onClick={() => void navigate('/settings/portals')}><ChevronLeft size={20} aria-hidden /></IconButton>
        <h1 className="min-w-0 flex-1 truncate text-xl font-semibold">{v.name || title}</h1>
        <Button pending={form.pending} onClick={() => void form.submit()}>Save Changes</Button>
      </header>
      <div className="flex min-h-0 flex-1 max-md:flex-col max-md:overflow-y-auto">
        <form ref={body} aria-label={title} noValidate onSubmit={(x) => x.preventDefault()} className="flex w-[494px] shrink-0 flex-col gap-6 overflow-y-auto border-r border-line p-8 max-md:w-full max-md:overflow-visible max-md:border-r-0 max-md:p-4">
          <SaveNotices form={form} />
          <div className="flex items-start gap-4">
            <span className="mt-4 flex size-14 shrink-0 items-center justify-center rounded-full border border-tint-line bg-row text-tint-line"><AppWindow size={24} aria-hidden /></span>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <TitleInput label="Portal Name" placeholder="Name this portal" autoFocus={!portal} value={v.name} onChange={(x) => set('name', x)} error={e.name} />
              {!welcoming && <Button variant="text" size="sm" className="self-start" icon={<SquarePen size={16} aria-hidden />} onClick={() => setWelcoming(true)}>Add Welcome Text</Button>}
            </div>
          </div>
          {welcoming && <TextArea label="Welcome Text" placeholder="Shown above the form" autoFocus={!portal?.welcome} value={v.welcome} onChange={(x) => set('welcome', x)} error={e.welcome} />}
          <div className="flex flex-col gap-2"><h2 className="text-base font-bold">Configure Form Fields</h2><p>Decide what the form asks for and what must be answered. Changes apply as soon as you save.</p></div>
          <div className="flex flex-col gap-4">
            <Card label="Request Title" value={{ shown: true, required: true }} />
            <Card label="Location" {...field('location')}>
              <div role="radiogroup" aria-label="Locations offered" className="flex flex-col gap-3">
                <Radio group={group} label="Any location" checked={!v.onlyOne} onSelect={() => set('onlyOne', false)} />
                <Radio group={group} label="Only one location" checked={v.onlyOne} onSelect={() => set('onlyOne', true)} />
              </div>
              {v.onlyOne ? <RecordPicker hideLabel label="Portal location" source={locationSource} value={v.location} onChange={(x) => set('location', x)} error={e.locationId} /> : <Warning>Portals are public. Anyone with the link can see the names of {v.customer[0] ? 'this customer’s' : 'your'} locations.</Warning>}
            </Card>
            <Card label="Asset" {...field('asset')}><Warning>{v.onlyOne && v.fields.location.shown ? 'Portals are public. Anyone with the link can see the names of the assets at this location.' : v.customer[0] ? 'Portals are public. Anyone with the link can see the names of this customer’s assets.' : 'Portals are public. Anyone with the link can see the names of your assets.'}</Warning></Card>
            <Card label="Description" {...field('description')} />
            <Card label="Contact Information" {...field('contact')}>
              <Checkbox label="Accept only an email address" checked={v.contactEmailOnly} onChange={(x) => set('contactEmailOnly', x)} />
              <Checkbox label="Offer to email people about their request" checked={v.emailUpdates} onChange={(x) => set('emailUpdates', x)} />
            </Card>
            <Card label="Pictures" {...field('pictures')} />
            <Card label="Files" {...field('files')} />
          </div>
          <div className="flex flex-col gap-1.5">
            <RecordPicker label="Customer" source={customerSource} value={v.customer} onChange={(x) => set('customer', x)} error={e.customerId} />
            <p className="text-[13px] text-muted">Offers only this customer’s locations and assets, and marks the work as theirs.</p>
          </div>
          <Input label="Support Contact" placeholder="Email or phone number" hint="Shown below the form, for people who need help with it." value={v.supportContact} onChange={(x) => set('supportContact', x)} error={e.supportContact} />
        </form>
        <section aria-label="Preview" className="min-w-0 flex-1 overflow-y-auto bg-tint p-10 max-md:flex-none max-md:overflow-visible max-md:p-4">
          <div className="mx-auto flex max-w-[560px] flex-col gap-6 rounded-lg border border-line bg-white p-6">
            {v.welcome && <p className="whitespace-pre-line wrap-anywhere">{v.welcome}</p>}
            <PortalFields values={emptyRequest} portal={{
              name: v.name, welcome: v.welcome, organization: organization.name, colour: null, hasLogo: false, fields: v.fields, contactEmailOnly: v.contactEmailOnly,
              location: place ? { id: place.id, name: place.name } : null, emailUpdates: v.emailUpdates, supportContact: v.supportContact,
            }} />
            <div className="flex justify-end border-t border-line pt-5"><Button disabled>Submit Request</Button></div>
          </div>
        </section>
      </div>
      <DiscardDialog form={form} />
    </div>
  );
}

export const NewPortal = () => <Editor />;

export function EditPortal() {
  const id = useParams().id!;
  // Loaded once: what others save meanwhile must not replace what is being typed.
  const { data, error, refetch } = useQuery({ queryKey: ['portals', id], queryFn: () => api<Portal>(`/portals/${id}`), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  if (!data) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />;
  return <Editor key={id} portal={data} />;
}
