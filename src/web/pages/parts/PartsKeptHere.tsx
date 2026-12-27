import { Link } from 'react-router';
import type { Part } from '@shared/contracts/part';
import { useCan } from '../../api';
import { Section } from '../../ui/detail/Detail';
import { units } from '../../ui/form/numbers';
import { LoadMore } from '../../ui/LoadMore';
import { usePages } from '../../ui/usePages';
import { partTile, RestockBadge } from './common';

/** What is kept at one location or anywhere inside it. */
export const PartsKeptHere = ({ locationId }: { locationId: string }) => (useCan('part.view') ? <Kept locationId={locationId} /> : null);

function Kept({ locationId }: { locationId: string }) {
  const parts = usePages<Part>(['parts', 'at', locationId], '/parts', { filter: [{ field: 'location', op: 'in', values: [locationId] }], sort: 'name:asc' }, 10);
  if (!parts.items.length) return null;
  return (
    <Section title={`Parts (${parts.total})`}>
      <div>
        <ul>{parts.items.map((part) => {
          const here = part.stock.find((s) => s.location.id === locationId);
          return (
            <li key={part.id}>
              <Link to={`/parts/${part.id}`} className="flex items-center gap-3 rounded py-2 hover:bg-row">
                {partTile(part, 32)}<span className="min-w-0 flex-1 truncate">{part.name}{here?.area && <span className="text-muted">, {here.area}</span>}</span>
                {here?.needsRestock && <RestockBadge />}<span className="text-muted">{here ? units(here.quantity) : 'In a sub-location'}</span>
              </Link>
            </li>
          );
        })}</ul>
        <LoadMore list={parts} />
      </div>
    </Section>
  );
}
