import { Cog, MapPin, Network, ScanLine } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { FoundCode } from '@shared/contracts/code';
import { api, ApiError, messageOf, useCan } from '../../api';
import { Button } from '../../ui/controls';
import { IconTile } from '../../ui/display';
import { refItem } from '../../ui/pickers/sources';
import { Scanner } from '../../ui/Scanner';

const KIND = {
  location: { icon: MapPin, label: 'Location', path: '/locations' },
  asset: { icon: Network, label: 'Asset', path: '/assets' },
  part: { icon: Cog, label: 'Part', path: '/parts' },
};
const prefillFor = ({ type, id, name, location }: FoundCode) =>
  type === 'part' ? { parts: [{ id, name }] } : type === 'location' ? { location: { id, name } } : { asset: { id, name }, ...(location && !location.deleted ? { location: refItem(location) } : {}) };

type Result = { found: FoundCode } | { problem: string };

/** Finds what a label on a wall, a machine or a shelf belongs to. */
export function Scan() {
  const navigate = useNavigate();
  const canCreate = useCan('workorder.create');
  const [result, setResult] = useState<Result | null>(null);
  const [looking, setLooking] = useState(false);

  const look = async (code: string) => {
    // Links to a portal, a quote or a work order can be printed as a code too.
    const link = /^https?:\/\//i.test(code) && URL.canParse(code) ? new URL(code) : null;
    if (link) {
      if (link.origin === location.origin) return void navigate(link.pathname + link.search);
      return setResult({ problem: `This code leads to another website, ${link.hostname}, so it was not opened.` });
    }
    if (code.length > 80) return setResult({ problem: 'This code does not belong to anything here.' });
    setLooking(true);
    try {
      setResult({ found: await api<FoundCode>(`/codes/lookup?code=${encodeURIComponent(code)}`) });
    } catch (err) {
      setResult({ problem: err instanceof ApiError && err.code === 'not_found' ? `Nothing here that you may see has the code “${code}”.` : messageOf(err) });
    }
    setLooking(false);
  };
  const found = result && 'found' in result ? result.found : null;
  const again = <Button variant="outline" icon={<ScanLine size={17} aria-hidden />} onClick={() => setResult(null)}>Scan Another</Button>;
  return (
    <div className="h-full overflow-y-auto p-4 pb-12">
      <div className="mx-auto flex max-w-md flex-col gap-5">
        <h1 className="text-[32px] leading-10 font-bold">Scan</h1>
        {looking ? <p role="status" className="py-12 text-center text-muted">Looking it up…</p> : !result ? (
          <>
            <p className="text-muted">Scan the code of a location, an asset or a part to open it.</p>
            <Scanner onCode={(code) => void look(code)} />
          </>
        ) : found ? (
          <section aria-label="Found" className="flex flex-col gap-5 rounded-lg border border-line p-5">
            <div className="flex items-center gap-4">
              <IconTile icon={KIND[found.type].icon} />
              <div className="min-w-0">
                <p role="status" className="text-lg font-semibold wrap-anywhere">{found.name}</p>
                <p className="text-muted">{KIND[found.type].label}{found.location && `, ${found.location.name}`}</p>
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <Button onClick={() => void navigate(`${KIND[found.type].path}/${found.id}`)}>Open {KIND[found.type].label}</Button>
              {canCreate && <Button variant="outline" onClick={() => void navigate('/workorders/create', { state: prefillFor(found) })}>New Work Order</Button>}
              {again}
            </div>
          </section>
        ) : (
          <>
            <p role="alert" className="rounded border border-line bg-canvas p-4 wrap-anywhere">{'problem' in result ? result.problem : ''}</p>
            {again}
          </>
        )}
      </div>
    </div>
  );
}
