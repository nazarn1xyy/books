import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { Book } from '@/entities/book/model/types';
import { searchFlibusta, searchLocalCatalog } from '@/shared/catalog/flibustaApi';
import { useDebouncedValue } from '@/shared/lib/hooks/useDebouncedValue';

export const MIN_SEARCH_LENGTH = 1;
const STALE_MS = 10 * 60 * 1000;
/** Flibusta is slow: ask it only once the reader has stopped typing. */
const LIVE_PAUSE_MS = 700;

interface CatalogSearch {
  books: Book[];
  isLoading: boolean;
  isError: boolean;
  retry(): void;
}

/**
 * Results follow the typing from our copy of the catalog. Only when it knows nothing about the
 * query (a brand-new book, or a failed request) is Flibusta itself searched.
 */
export function useCatalogSearch(query: string): CatalogSearch {
  const q = query.trim();
  const key = q.toLowerCase();
  const enabled = q.length >= MIN_SEARCH_LENGTH;
  const local = useQuery({
    queryKey: ['catalog', 'books', key],
    queryFn: () => searchLocalCatalog(q),
    enabled,
    staleTime: STALE_MS,
    retry: false,
    placeholderData: keepPreviousData, // the last results stay while the next ones load
  });
  const localMissed = enabled && !local.isPlaceholderData && (local.isError || local.data?.length === 0);

  const settled = useDebouncedValue(key, LIVE_PAUSE_MS) === key;
  const live = useQuery({
    queryKey: ['catalog', 'search', key],
    queryFn: () => searchFlibusta(q),
    enabled: localMissed && settled,
    staleTime: STALE_MS,
  });

  if (!localMissed) {
    return { books: local.data ?? [], isLoading: local.isLoading, isError: false, retry: () => void local.refetch() };
  }
  return {
    books: live.data ?? [],
    isLoading: live.isPending,
    isError: live.isError,
    retry: () => void live.refetch(),
  };
}
