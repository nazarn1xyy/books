import { useEffect } from 'react';
import type { Book } from '@/entities/book/model/types';
import { preloadBooks } from '@/shared/catalog/bookLoader';
import { savesData } from '@/shared/lib/savesData';

const TOP_RESULTS = 2;
/** The reader is looking at the results, not typing on. */
const SETTLED_MS = 1_000;

/** Downloads the top results while the reader looks at them, so opening one is instant. */
export function usePreloadBooks(books: readonly Book[]): void {
  const ids = books
    .slice(0, TOP_RESULTS)
    .map((book) => book.id)
    .join(',');
  useEffect(() => {
    if (!ids || savesData()) return;
    let cancelled = false;
    const timer = setTimeout(() => void preloadBooks(ids.split(','), () => cancelled), SETTLED_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ids]);
}
