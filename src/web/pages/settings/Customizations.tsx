import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { BRAND_COLOURS, IDLE_CHOICES, isReadable, USUAL_COLOUR } from '@shared/brand';
import { updateOrg } from '@shared/contracts/org';
import { api, type Me, refresh } from '../../api';
import { Logo } from '../../shell/Logo';
import { Button, Input, Select, TextArea } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { ErrorState, Skeleton } from '../../ui/display';
import { DiscardDialog, SaveNotices } from '../../ui/form/RecordForm';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { useToast } from '../../ui/toast';

type Org = Me['organization'];
const valuesOf = (org: Org) => ({ colour: org.colour ?? USUAL_COLOUR, emailFooter: org.emailFooter ?? '', idleMinutes: String(org.idleMinutes ?? 'never') });
const isColour = (text: string) => /^#[0-9a-f]{6}$/i.test(text);
const inWords = (minutes: number) => (minutes < 60 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`);

const Card = ({ title, about, children }: { title: string; about: string; children: ReactNode }) => (
  <section aria-label={title} className="flex flex-col gap-4 rounded border border-line bg-white p-4 md:p-6">
    <div><h2 className="text-xl font-semibold">{title}</h2><p className="text-muted">{about}</p></div>
    {children}
  </section>
);

/** Roughly what an email looks like. */
const EmailPreview = ({ org, colour, footer }: { org: Org; colour: string; footer: string }) => (
  <div role="img" aria-label="What an email looks like" className="max-w-md rounded border border-line bg-canvas p-4">
    <div className="flex flex-col gap-3 rounded border border-line border-t-4 bg-white p-4" style={{ borderTopColor: colour }}>
      <p className="font-semibold">{org.name}</p>
      <p>You have a new work order: Change the air filters.</p>
      <p className="text-[#1d4ed8] underline">https://…/workorders</p>
      {footer.trim() && <p className="border-t border-line pt-3 text-[13px] wrap-anywhere whitespace-pre-line text-muted">{footer}</p>}
    </div>
  </div>
);

function Form({ org, onSaved }: { org: Org; onSaved(): void }) {
  const client = useQueryClient();
  const toast = useToast();
  const form = useRecordForm({
    start: valuesOf(org),
    version: org.version,
    labels: { colour: 'Colour', emailFooter: 'Text below every email', idleMinutes: 'Sign people out' },
    toInput: ({ colour, emailFooter, idleMinutes }) => ({ colour: colour.toLowerCase() === USUAL_COLOUR ? null : colour, emailFooter, idleMinutes: idleMinutes === 'never' ? null : Number(idleMinutes) }),
    schema: updateOrg.pick({ colour: true, emailFooter: true, idleMinutes: true }),
    save: (body) => api<Org>('/org', { method: 'PATCH', body }),
    latest: async () => {
      const now = await api<Org>('/org');
      return { values: valuesOf(now), version: now.version };
    },
    onSaved: (saved) => {
      client.setQueryData(['org'], saved);
      onSaved();
      void refresh(client, 'organization');
      toast('Settings saved');
    },
  });
  const { values: v, set, errors: e } = form;
  const shown = isColour(v.colour) && isReadable(v.colour.toLowerCase()) ? v.colour : (org.colour ?? USUAL_COLOUR);
  const times = [...new Set([...IDLE_CHOICES, ...(org.idleMinutes ? [org.idleMinutes] : [])])].sort((a, b) => a - b);
  return (
    <>
      <SaveNotices form={form} />
      <Card title="Logo" about="Shown in the app, on printed pages, and where people open a link.">
        <div className="flex items-center gap-4"><Logo name={org.name} src={org.logoUrl} size={64} /><Link to="/settings/general" className="font-medium text-accent">Change it under General</Link></div>
      </Card>
      <Card title="Colour" about="Used for buttons, links and what is chosen.">
        <div role="group" aria-label="Colours" className="flex flex-wrap gap-2">
          {Object.entries(BRAND_COLOURS).map(([name, hex]) => {
            const chosen = v.colour.toLowerCase() === hex;
            return <button key={hex} type="button" aria-label={name} title={name} aria-pressed={chosen} onClick={() => set('colour', hex)} className={cx('inline-flex size-10 items-center justify-center rounded-full text-white', chosen && 'ring-2 ring-ink ring-offset-2')} style={{ background: hex } as CSSProperties}>{chosen && <Check size={18} aria-hidden />}</button>;
          })}
        </div>
        <div className="w-48"><Input label="Or enter a colour" maxLength={7} placeholder="#246bfd" value={v.colour} onChange={(x) => set('colour', x.trim())} error={e.colour} /></div>
      </Card>
      <Card title="Emails" about="How emails from the app look.">
        <div className="max-w-xl"><TextArea label="Text below every email" maxLength={500} placeholder="For example where to call in an emergency" value={v.emailFooter} onChange={(x) => set('emailFooter', x)} error={e.emailFooter} /></div>
        <EmailPreview org={org} colour={shown} footer={v.emailFooter} />
      </Card>
      <Card title="Security" about="For computers that several people use.">
        <div className="max-w-xs"><Select label="Sign people out" value={v.idleMinutes} onChange={(x) => set('idleMinutes', x)} error={e.idleMinutes} options={[{ value: 'never', label: 'Only when they choose to' }, ...times.map((m) => ({ value: String(m), label: `After ${inWords(m)} without use` }))]} /></div>
      </Card>
      <div><Button pending={form.pending} onClick={() => void form.submit()}>Save</Button></div>
      <DiscardDialog form={form} />
    </>
  );
}

export function Customizations() {
  // Only one's own saving starts the form anew. What someone else saves must not wipe out what is being typed.
  const [round, setRound] = useState(0);
  const { data: org, error, refetch } = useQuery({ queryKey: ['org'], queryFn: () => api<Org>('/org') });
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4 pb-12">
      <h1 className="pb-2 text-[32px] leading-10 font-bold">Customizations</h1>
      {org ? <Form key={round} org={org} onSaved={() => setRound(round + 1)} /> : error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />}
    </div>
  );
}
