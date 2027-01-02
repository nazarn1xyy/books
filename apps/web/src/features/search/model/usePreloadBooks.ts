import { useEffect } from 'react';
import { CATALOG_PREPARE_MAX } from '@libify/shared/constants';
import type { Book } from '@/entities/book/model/types';
import { preloadBooks } from '@/shared/catalog/bookLoader';
import { savesData } from '@/shared/lib/savesData';
import { services } from '@/shared/services';

const ON_DEVICE = 2;
/** The reader is looking at the books, not typing on. */
const SETTLED_MS = 800;

interface Options {
  /** How many of the first books to download to this device; the next ones only to our server. */
  onDevice?: number;
}

/**
 * While the reader looks at a list, its first books are downloaded here and the following ones to
 * our server, so opening either does not wait for Flibusta.
 */
export function usePreloadBooks(books: readonly Book[], { onDevice = ON_DEVICE }: Options = {}): void {
  const ids = books
    .slice(0, onDevice + CATALOG_PREPARE_MAX)
    .map((book) => book.id)
    .join(',');
  useEffect(() => {
    if (!ids) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const all = ids.split(',');
      const here = savesData() ? [] : all.slice(0, onDevice);
      const onServer = all.slice(here.length, here.length + CATALOG_PREPARE_MAX);
      if (here.length > 0) void preloadBooks(here, () => cancelled);
      if (onServer.length > 0) services().catalog.prepareBooks(onServer).catch(() => {}); // only a head start
    }, SETTLED_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ids, onDevice]);
}
