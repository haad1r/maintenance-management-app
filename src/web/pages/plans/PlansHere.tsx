import { Link } from 'react-router';
import type { Plan } from '@shared/contracts/plan';
import { useCan } from '../../api';
import { useFormat } from '../../format';
import { Section } from '../../ui/detail/Detail';
import { IconTile } from '../../ui/display';
import { LoadMore } from '../../ui/LoadMore';
import { usePages } from '../../ui/usePages';
import { PlanIcon } from './common';

/** The maintenance plans of an asset or a location. */
export const PlansHere = (props: { field: 'asset' | 'location'; id: string }) => (useCan('plan.view') ? <Here {...props} /> : null);

function Here({ field, id }: { field: 'asset' | 'location'; id: string }) {
  const { day } = useFormat();
  const plans = usePages<Plan>(['plans', 'at', id], '/plans', { filter: [{ field, op: 'in', values: [id] }], sort: 'name:asc' }, 10);
  if (!plans.items.length) return null;
  return (
    <Section title={`Maintenance Plans (${plans.total})`}>
      <div>
        <ul>{plans.items.map((p) => {
          const target = p.targets.find((t) => t[field]?.id === id);
          const next = p.upcoming.find((u) => u.targetId === target?.id);
          return (
            <li key={p.id}>
              <Link to={`/plans/${p.id}`} className="flex items-center gap-3 rounded py-2 hover:bg-row">
                <IconTile icon={PlanIcon} size={32} /><span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="text-muted">{!p.active ? 'Paused' : next && `Next ${day(next.date)}`}</span>
              </Link>
            </li>
          );
        })}</ul>
        <LoadMore list={plans} />
      </div>
    </Section>
  );
}
