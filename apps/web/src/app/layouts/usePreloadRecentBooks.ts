import { useEffect } from 'react';
import { savesData } from '@/shared/lib/savesData';
import { getMyBookIds, getReadingProgress } from '@/shared/storage/storage';

const RECENT_BOOKS = 3;
/** Long enough for the page itself (covers, sync) to settle first. */
const IDLE_MS = 1_500;

/** Books the reader is most likely to open next: read last, then added last. */
function recentBookIds(): string[] {
  return getMyBookIds()
    .reverse()
    .map((id) => ({ id, lastRead: getReadingProgress(id)?.lastRead ?? 0 }))
    .sort((a, b) => b.lastRead - a.lastRead)
    .slice(0, RECENT_BOOKS)
    .map(({ id }) => id);
}

async function prepare(isCancelled: () => boolean): Promise<void> {
  // Loaded on demand: the parser stays out of the start-up bundle.
  const { preloadBooks, warmBook } = await import('@/shared/catalog/bookLoader');
  const ids = recentBookIds();
  if (ids[0]) await warmBook(ids[0]);
  if (navigator.onLine && !savesData()) await preloadBooks(ids, isCancelled);
}

/**
 * While the reader browses: keeps the book being read in memory, so "continue" opens it at once, and
 * downloads recent books missing on this device (new phone, reinstalled app, cleared storage).
 */
export function usePreloadRecentBooks(): void {
  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void prepare(() => cancelled).catch(() => {}), IDLE_MS);
    };
    schedule();
    // The library may arrive from the server later than the page opens.
    window.addEventListener('storage-update', schedule);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('storage-update', schedule);
    };
  }, []);
}
