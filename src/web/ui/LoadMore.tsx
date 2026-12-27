import { Button } from './controls';

export function LoadMore({ list }: { list: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage(): unknown } }) {
  if (!list.hasNextPage) return null;
  return <div className="p-3 text-center"><Button variant="text" size="sm" pending={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Load More</Button></div>;
}
