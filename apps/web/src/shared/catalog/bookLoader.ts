import { getCachedBookIds } from './bookCache';
import { fetchBookContent } from './flibustaApi';

export type LoadedBook = Awaited<ReturnType<typeof fetchBookContent>>;

/** Books kept in memory: reopening one, or opening a warmed one, needs no loading state at all. */
const MAX_IN_MEMORY = 3;
const inMemory = new Map<string, LoadedBook>();
const inflight = new Map<string, Promise<LoadedBook>>();

function keep(id: string, book: LoadedBook): LoadedBook {
  inMemory.delete(id);
  // A PDF can be hundreds of megabytes, and pdf.js takes its buffer away.
  if (!book.pdfData) inMemory.set(id, book);
  for (const oldest of inMemory.keys()) {
    if (inMemory.size <= MAX_IN_MEMORY) break;
    inMemory.delete(oldest);
  }
  return book;
}

/** The book, if it can be shown without waiting. */
export function loadedBook(id: string | undefined): LoadedBook | undefined {
  return id === undefined ? undefined : inMemory.get(id);
}

/** One load per book at a time: remounts, quick re-opens and the background preload share it. */
export function loadBook(id: string): Promise<LoadedBook> {
  const ready = inMemory.get(id);
  if (ready) return Promise.resolve(keep(id, ready));
  let pending = inflight.get(id);
  if (!pending) {
    pending = fetchBookContent(id)
      .then((book) => keep(id, book))
      .finally(() => inflight.delete(id));
    inflight.set(id, pending);
  }
  return pending;
}

/** Reads a book stored on this device into memory. Never touches the network. */
export async function warmBook(id: string, load: (id: string) => Promise<unknown> = loadBook): Promise<void> {
  if (inMemory.has(id) || !(await getCachedBookIds()).has(id)) return;
  await load(id).catch(() => {});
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
