import { useQuery } from '@tanstack/react-query';
import { api, useCan } from '../api';
import { Avatar } from '../ui/display';
import type { Role } from '@shared/contracts/role';
import type { Person } from '@shared/contracts/people';
import type { Page } from '@shared/filters';

export function Support() {
  const canSee = useCan('people.view');
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Page<Role>>('/roles'), enabled: canSee });
  const adminRole = roles.data?.items?.find((r) => r.preset === 'administrator')?.id;
  const filter = JSON.stringify([{ field: 'role', op: 'in', values: [adminRole] }, { field: 'status', op: 'in', values: ['active'] }]);
  const people = useQuery({
    queryKey: ['people', 'administrators', adminRole],
    queryFn: () => api<Page<Person>>(`/people?limit=100&filter=${encodeURIComponent(filter)}`),
    enabled: !!adminRole,
  });
  return (
    <div className="flex max-w-2xl flex-col gap-5 p-6 max-md:p-4">
      <h1 className="text-[32px] leading-10 font-bold">Support</h1>
      <p>If something is not working, or you need access to more of the app, contact an Administrator of your organization.</p>
      <ul className="flex flex-col gap-3">
        {people.data?.items.map((p) => (
          <li key={p.id} className="flex items-center gap-3">
            <Avatar name={p.name} src={p.avatarUrl} size={36} />
            <span><span className="block font-medium">{p.name}</span><a href={`mailto:${p.email}`} className="text-primary hover:underline">{p.email}</a></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
