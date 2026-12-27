import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Permission } from '@shared/permissions';
import { useCan } from '../api';
import { EmptyState } from '../ui/display';

export const NoAccess = () => <EmptyState icon={Lock} title="You do not have access to this page." />;

/** Says so plainly when a page is not for this person. The server refuses them too. */
export function Allowed({ needs, children }: { needs: Permission; children: ReactNode }) {
  return useCan(needs) ? children : <NoAccess />;
}
