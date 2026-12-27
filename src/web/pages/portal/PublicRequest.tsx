import { useQuery } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { z } from 'zod';
import { isEmail, portalErrors, publicRequest, type PublicPortal } from '@shared/contracts/portal';
import { api, ApiError } from '../../api';
import { Button } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { DiscardDialog, SaveNotices } from '../../ui/form/RecordForm';
import { useRecordForm } from '../../ui/form/useRecordForm';
import { UploadContext } from '../../ui/pickers/FilePicker';
import { idsOf } from '../../ui/pickers/sources';
import { emptyRequest, PortalFields } from './PortalFields';
import { cardClass, PublicOwner, PublicPage } from './PublicPage';

/** The server's own rules, all at once, so that nobody has to try again for each one. */
const rulesOf = (portal: PublicPortal) =>
  z.unknown().superRefine((value, ctx) => {
    const checked = publicRequest.safeParse(value);
    for (const { path, message } of checked.error?.issues ?? []) ctx.addIssue({ code: 'custom', path, message });
    for (const [field, message] of Object.entries(portalErrors(portal, value as z.output<typeof publicRequest>))) ctx.addIssue({ code: 'custom', path: [field], message });
  });

function RequestForm({ portal, token, onSent }: { portal: PublicPortal; token: string; onSent(updatesTo: string): void }) {
  const [trap, setTrap] = useState('');
  const body = useRef<HTMLFormElement>(null);
  const schema = useMemo(() => rulesOf(portal), [portal]);
  const form = useRecordForm({
    start: emptyRequest,
    labels: {},
    toInput: (v) => ({
      title: v.title.trim(),
      description: v.description.trim(),
      contact: v.contact.trim(),
      locationId: v.location[0]?.id ?? portal.location?.id ?? null,
      assetId: v.asset[0]?.id ?? null,
      pictures: idsOf(v.pictures),
      files: idsOf(v.files),
      wantsUpdates: v.wantsUpdates,
      website: trap,
    }),
    schema,
    save: async (input) => {
      await api(`/public/portals/${token}/requests`, { body: input });
      const { contact, wantsUpdates } = input as z.output<typeof publicRequest>;
      return wantsUpdates && isEmail(contact) ? contact : '';
    },
    onSaved: onSent,
  });
  useEffect(() => {
    if (form.failures) body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [form.failures]);
  return (
    <form ref={body} aria-label={portal.name} noValidate className={cardClass} onSubmit={(e) => {
      e.preventDefault();
      void form.submit();
    }}>
      <SaveNotices form={form} />
      <UploadContext value={form.trackUpload}><PortalFields portal={portal} token={token} values={form.values} errors={form.errors} set={form.set} /></UploadContext>
      {/* Programs that fill in every field give themselves away here. Its name means nothing to browsers that fill in addresses. */}
      <div aria-hidden className="absolute -left-[9999px]"><input name="leave-this-empty" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} /></div>
      <div className="flex items-center justify-end gap-4 border-t border-line pt-5">
        {form.uploading && <span role="status" className="text-muted">Waiting for files to upload…</span>}
        <Button type="submit" pending={form.pending} disabled={form.uploading} className="max-sm:w-full">Submit Request</Button>
      </div>
      <DiscardDialog form={form} />
    </form>
  );
}

/** Open to anyone with the link; nobody signs in here. */
export function PublicRequest() {
  const token = encodeURIComponent(useParams().token!);
  const [round, setRound] = useState(0);
  /** Null until it is sent; then the address that updates go to, if any. */
  const [sent, setSent] = useState<string | null>(null);
  const { data: portal, error, refetch } = useQuery({ queryKey: ['portal', token], queryFn: () => api<PublicPortal>(`/public/portals/${token}`), refetchOnWindowFocus: false });
  if (!portal) {
    if (!error) return <PublicPage><Skeleton /></PublicPage>;
    if (error instanceof ApiError && error.code === 'not_found') {
      return <PublicPage><div className={cardClass}><h1 className="text-xl font-semibold">Request not available</h1><p>This link does not work any more. Ask whoever gave it to you for a new one.</p></div></PublicPage>;
    }
    return <PublicPage><ErrorState error={error} onRetry={() => void refetch()} /></PublicPage>;
  }
  return (
    <PublicPage>
      <header className="flex flex-col gap-3">
        <PublicOwner colour={portal.colour} name={portal.organization} logo={portal.hasLogo ? `/api/v1/public/portals/${token}/logo` : null} />
        <h1 className="text-2xl font-bold wrap-anywhere">{portal.name}</h1>
        {portal.welcome && <p className="whitespace-pre-line wrap-anywhere">{portal.welcome}</p>}
      </header>
      {sent === null ? <RequestForm key={round} portal={portal} token={token} onSent={setSent} /> : (
        <section role="status" className={`${cardClass} items-center text-center`}>
          <CircleCheck size={48} className="text-c-green" aria-hidden />
          <h2 className="text-xl font-semibold">Your request was sent</h2>
          <p>{sent ? `We will email ${sent} when it is decided and when it is done.` : 'Thank you for telling us.'}</p>
          <Button variant="outline" onClick={() => {
            setSent(null);
            setRound(round + 1);
          }}>Send Another</Button>
        </section>
      )}
      {portal.supportContact && <p className="text-center text-muted wrap-anywhere">Need help? {isEmail(portal.supportContact) ? <a href={`mailto:${portal.supportContact}`} className="text-primary underline">{portal.supportContact}</a> : portal.supportContact}</p>}
    </PublicPage>
  );
}
