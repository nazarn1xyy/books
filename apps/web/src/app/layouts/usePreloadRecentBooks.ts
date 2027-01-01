import { useEffect } from 'react';
import { getMyBookIds, getReadingProgress } from '@/shared/storage/storage';

const RECENT_BOOKS = 3;
/** Long enough for the page itself (covers, sync) to settle first. */
const IDLE_MS = 4_000;

const savesData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/** Books the reader is most likely to open next: read last, then added last. */
function recentBookIds(): string[] {
  return getMyBookIds()
    .reverse()
    .map((id) => ({ id, lastRead: getReadingProgress(id)?.lastRead ?? 0 }))
    .sort((a, b) => b.lastRead - a.lastRead)
    .slice(0, RECENT_BOOKS)
    .map(({ id }) => id);
}

/**
 * Downloads the recent books missing on this device (new phone, reinstalled app, cleared storage)
 * while the reader browses, so "continue reading" opens them from the local cache.
 */
export function usePreloadRecentBooks(): void {
  useEffect(() => {
    if (savesData()) return;
    let cancelled = false;
    let timer = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!navigator.onLine) return;
        // Loaded on demand: the parser stays out of the start-up bundle.
        import('@/shared/catalog/bookLoader').then(({ preloadBooks }) => preloadBooks(recentBookIds(), () => cancelled)).catch(() => {});
      }, IDLE_MS);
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
