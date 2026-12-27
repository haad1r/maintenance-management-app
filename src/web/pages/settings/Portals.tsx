import { useQuery, useQueryClient } from '@tanstack/react-query';
import { EllipsisVertical, ExternalLink, Link2, Pencil, QrCode, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { type Portal, portalPath } from '@shared/contracts/portal';
import type { Page } from '@shared/filters';
import { api, messageOf, refresh } from '../../api';
import { Button, IconButton, Toggle } from '../../ui/controls';
import { EmptyState, ErrorState, Skeleton } from '../../ui/display';
import { Dialog, Menu } from '../../ui/overlays';
import { useToast } from '../../ui/toast';

const addressOf = (p: Portal) => window.location.origin + portalPath(p.token);

export function Portals() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [asking, setAsking] = useState<{ what: 'qr' | 'link' | 'delete'; portal: Portal } | null>(null);
  const [pending, setPending] = useState(false);
  const { data, error, refetch } = useQuery({ queryKey: ['portals'], queryFn: () => api<Page<Portal>>('/portals') });

  const copy = async (p: Portal) => {
    try {
      await navigator.clipboard.writeText(addressOf(p));
      toast('Link copied');
    } catch {
      toast('The link could not be copied. Open the portal and copy its address instead.', 'error');
    }
  };
  const run = async (path: string, init: { method: string; body?: object }, done: string) => {
    setPending(true);
    try {
      await api(`/portals/${path}`, init);
      toast(done);
      setAsking(null);
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setPending(false);
      refresh(client, 'portal');
    }
  };
  const create = <Button onClick={() => void navigate('/settings/portals/create')}>New Portal</Button>;
  const head = 'h-12 border-b border-line px-4 font-medium text-muted';
  const close = () => setAsking(null);
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <div className="flex items-center justify-between max-md:flex-wrap max-md:gap-3"><h1 className="text-[32px] leading-10 font-bold">Request Portals</h1>{data && data.total > 0 && create}</div>
      <p className="max-w-3xl text-muted">A portal is a page where anyone with its link can ask for work, without signing in. What they send appears under Requests.</p>
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton />) : !data.total ? <EmptyState icon={Link2} title="No portals yet.">{create}</EmptyState> : (
        <div className="rounded border border-line max-md:shrink-0 max-md:overflow-x-auto">
          <table aria-label="Portals" className="w-full max-md:min-w-[900px] table-fixed border-separate border-spacing-0 text-left [&_tbody_tr:last-child_td]:border-b-0">
            <thead><tr><th scope="col" className={head}>Name</th><th scope="col" className={`${head} w-[220px]`}>Location</th><th scope="col" className={`${head} w-[170px]`}>Accepts Requests</th><th scope="col" className={`${head} w-[310px]`}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id} className="*:border-b *:border-line *:px-4 *:py-3">
                  <td className="wrap-anywhere"><Link to={`/settings/portals/${p.id}`} className="font-medium hover:underline">{p.name}</Link></td>
                  <td className="truncate text-muted">{!p.fields.location.shown ? 'Not asked' : (p.location?.name ?? (p.customer ? `${p.customer.name}’s` : 'All'))}</td>
                  <td><Toggle label={`${p.name} accepts requests`} checked={p.enabled} disabled={pending} onChange={(enabled) => void run(p.id, { method: 'PATCH', body: { version: p.version, enabled } }, enabled ? 'The portal is open' : 'The portal is closed')} /></td>
                  <td>
                    <div className="flex items-center justify-end gap-2">
                      <Button variant="outline" size="sm" icon={<Link2 size={15} aria-hidden />} onClick={() => void copy(p)}>Copy Link</Button>
                      <Button variant="outline" size="sm" icon={<QrCode size={15} aria-hidden />} onClick={() => setAsking({ what: 'qr', portal: p })}>QR Code</Button>
                      <Menu label={`Actions for ${p.name}`} trigger={<IconButton label={`More for ${p.name}`}><EllipsisVertical size={18} aria-hidden /></IconButton>} items={[
                        { label: 'Edit', icon: <Pencil size={16} aria-hidden />, onSelect: () => void navigate(`/settings/portals/${p.id}`) },
                        { label: 'Open Portal', icon: <ExternalLink size={16} aria-hidden />, onSelect: () => void window.open(addressOf(p), '_blank', 'noopener') },
                        { label: 'Replace Link', icon: <RefreshCw size={16} aria-hidden />, onSelect: () => setAsking({ what: 'link', portal: p }) },
                        { label: 'Delete', danger: true, icon: <Trash2 size={16} aria-hidden />, onSelect: () => setAsking({ what: 'delete', portal: p }) },
                      ]} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {asking?.what === 'qr' && (
        <Dialog open onClose={close} title="QR Code" description="Print it and put it where people notice problems. Scanning it opens the portal." footer={
          <a href={`/api/v1/portals/${asking.portal.id}/qr?${asking.portal.token.slice(0, 6)}`} download={`${asking.portal.name}.svg`} className="inline-flex h-10 items-center rounded bg-primary px-5 font-semibold text-white hover:bg-primary-dark">Download</a>
        }>
          <img src={`/api/v1/portals/${asking.portal.id}/qr?${asking.portal.token.slice(0, 6)}`} alt={`QR code for ${asking.portal.name}`} className="mx-auto size-64" />
          <p className="pt-2 text-center wrap-anywhere text-muted">{addressOf(asking.portal)}</p>
        </Dialog>
      )}
      {asking?.what === 'link' && (
        <Dialog open onClose={close} title="Replace the link?" description={`The present link and QR code of “${asking.portal.name}” stop working at once. Printed codes must be replaced.`} footer={
          <><Button variant="text" onClick={close}>Cancel</Button><Button pending={pending} onClick={() => void run(`${asking.portal.id}/link`, { method: 'POST', body: {} }, 'The portal has a new link')}>Replace Link</Button></>
        } />
      )}
      {asking?.what === 'delete' && (
        <Dialog open onClose={close} title={`Delete “${asking.portal.name}”?`} description="Its link stops working. Requests that came through it stay." footer={
          <><Button variant="text" onClick={close}>Cancel</Button><Button variant="danger" pending={pending} onClick={() => void run(asking.portal.id, { method: 'DELETE' }, 'Portal deleted')}>Delete</Button></>
        } />
      )}
    </div>
  );
}
