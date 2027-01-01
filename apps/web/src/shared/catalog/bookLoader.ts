import { getCachedBookIds } from './bookCache';
import { fetchBookContent } from './flibustaApi';

const inflight = new Map<string, ReturnType<typeof fetchBookContent>>();

/** One load per book at a time: remounts, quick re-opens and the background preload share it. */
export function loadBook(id: string): ReturnType<typeof fetchBookContent> {
  let pending = inflight.get(id);
  if (!pending) {
    pending = fetchBookContent(id).finally(() => inflight.delete(id));
    inflight.set(id, pending);
  }
  return pending;
}

const isCatalogBook = (id: string) => /^\d+$/.test(id);
/** A book that failed once is left for the reader to retry, not hammered in the background. */
const attempted = new Set<string>();

/** Stores books on this device one by one, so opening them later needs no network. */
export async function preloadBooks(
  ids: readonly string[],
  isCancelled: () => boolean,
  load: (id: string) => Promise<unknown> = loadBook,
): Promise<void> {
  const cached = await getCachedBookIds();
  for (const id of ids) {
    if (isCancelled()) return;
    if (!isCatalogBook(id) || cached.has(id) || attempted.has(id)) continue;
    attempted.add(id);
    await load(id).catch(() => {});
  }
}
