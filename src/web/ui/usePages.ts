import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import type { Page } from '@shared/filters';
import { api } from '../api';
import { type ListQuery, listUrl } from './pickers/sources';

/** A list that grows with Load More. */
export function usePages<T extends { id: string }>(queryKey: unknown[], path: string, query: ListQuery, limit: number, enabled = true, read = (answer: unknown) => answer as Page<T>) {
  const result = useInfiniteQuery({
    queryKey: [...queryKey, query],
    queryFn: async ({ pageParam }) => read(await api(listUrl(path, { ...query, limit, offset: pageParam }))),
    initialPageParam: 0,
    getNextPageParam: (_last, pages) => {
      const loaded = pages.length * limit;
      return loaded < pages[0]!.total ? loaded : undefined;
    },
    placeholderData: keepPreviousData,
    enabled,
  });
  // A record changing pages between two requests could otherwise appear twice.
  const items = [...new Map(result.data?.pages.flatMap((p) => p.items).map((i) => [i.id, i])).values()];
  return { ...result, items, total: result.data?.pages[0]?.total ?? 0 };
}
