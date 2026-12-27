import { Link } from 'react-router';
import type { Meter } from '@shared/contracts/meter';
import { valueText } from '@shared/meters';
import { useCan } from '../../api';
import { Section } from '../../ui/detail/Detail';
import { LoadMore } from '../../ui/LoadMore';
import { usePages } from '../../ui/usePages';
import { meterTile, ReadingOverdue } from './common';

/** The meters of an asset, or at a location and anywhere inside it. */
export const MetersHere = (props: { field: 'asset' | 'location'; id: string }) => (useCan('meter.view') ? <Here {...props} /> : null);

function Here({ field, id }: { field: 'asset' | 'location'; id: string }) {
  const meters = usePages<Meter>(['meters', 'at', id], '/meters', { filter: [{ field, op: 'in', values: [id] }], sort: 'name:asc' }, 10);
  if (!meters.items.length) return null;
  return (
    <Section title={`Meters (${meters.total})`}>
      <div>
        <ul>{meters.items.map((m) => (
          <li key={m.id}>
            <Link to={`/meters/${m.id}`} className="flex items-center gap-3 rounded py-2 hover:bg-row">
              {meterTile(m, 32)}<span className="min-w-0 flex-1 truncate">{m.name}</span>
              {m.overdue && <ReadingOverdue />}<span className="text-muted">{m.last ? valueText(m.last.value, m.unit) : 'No reading'}</span>
            </Link>
          </li>
        ))}</ul>
        <LoadMore list={meters} />
      </div>
    </Section>
  );
}
