import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { cx } from '../ui/cx';

export function UnreadBadge({ of, className }: { of: string; className?: string }) {
  const { data } = useQuery({ queryKey: [of, 'unread-count'], queryFn: () => api<{ count: number }>(`/${of}/unread-count`) });
  if (!data?.count) return null;
  return (
    <span role="img" aria-label={`${data.count} unread`} className={cx('inline-flex h-4 min-w-4 items-center justify-center rounded-sm bg-primary px-1 text-[11px] font-semibold text-white', className)}>
      {data.count > 99 ? '99+' : data.count}
    </span>
  );
}
