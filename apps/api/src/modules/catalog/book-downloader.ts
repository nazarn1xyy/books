import { gunzipSync } from 'node:zlib';
import type { BookFormat } from '@libify/shared';
import { NotFoundError, UpstreamError } from '../../core/errors';
import type { FileCache } from '../../core/file-cache';
import { hedge } from '../../core/hedge';
import type { Logger } from '../../core/logger';
import { Semaphore } from '../../core/semaphore';
import { slimFb2 } from './book-slimmer';
import type { CatalogClient } from './catalog.client';

/** Disk problems: the book itself is fine, so it is streamed without being cached. */
const DISK_ERRORS = new Set(['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EROFS', 'ENOENT', 'ENOTDIR', 'EMFILE']);
const BODY_TIMEOUT_MS = 90_000;
const BODY_ATTEMPTS = 2;
/** Originals above this are kept as they are: unpacking them would not fit the API's memory. */
const MAX_SLIM_SOURCE_BYTES = 12 * 1024 * 1024;
const MAX_UPCOMING = 24;
const SLIM_SUFFIX = '.slim';

export interface BookDownload {
  body: ReadableStream<Uint8Array> | null;
  size: number | null;
  /** The body is a gzipped document (Content-Encoding), not the original file. */
  gzipped: boolean;
}

export interface BookDownloaderOptions {
  /** Silence from the catalog after which the mirror is asked too. */
  hedgeAfterMs?: number;
  /** Receives the cover found inside a downloaded book. */
  onCover?(bookId: string, image: Uint8Array): Promise<void>;
}

/**
 * Book files: from disk when someone has opened the book before, otherwise from the catalog.
 * The catalog often needs 5-60 s to answer for a book it has not served recently (the file itself
 * then takes well under a second), so a mirror with the same book ids is asked in parallel.
 */
export class BookDownloader {
  private readonly pending = new Map<string, Promise<void>>();
  /** One book at a time is unpacked in memory. */
  private readonly slimming = new Semaphore(1);
  /** Books to fetch ahead, one at a time: readers waiting for a book must not compete with them. */
  private upcoming: string[] = [];
  private preparing = false;
  private readonly hedgeAfterMs: number;

  constructor(
    private readonly client: CatalogClient,
    private readonly cache: FileCache,
    private readonly baseUrl: URL,
    private readonly mirrors: readonly URL[],
    private readonly logger: Logger,
    private readonly options: BookDownloaderOptions = {},
  ) {
    this.hedgeAfterMs = options.hedgeAfterMs ?? 100;
  }

  async open(bookId: string, format: BookFormat): Promise<BookDownload> {
    const key = `${bookId}.${format}`;
    const cached = await this.openStored(key);
    if (cached) return cached;

    await this.store(key, bookId, format);
    const stored = await this.openStored(key);
    if (stored) return stored;
    return { body: (await this.request(bookId, format, this.sources(format))).body, size: null, gzipped: false };
  }

  /** Passes the book's embedded cover to `onCover`, downloading the book when it is not stored yet. */
  async collectCover(bookId: string): Promise<void> {
    const key = `${bookId}.fb2`;
    if (!(await this.cache.has(key + SLIM_SUFFIX))) return this.store(key, bookId, 'fb2');
    const document = gunzipSync(await this.cache.read(key + SLIM_SUFFIX));
    const slim = await this.slimming.run(() => slimFb2(document));
    if (slim?.cover) await this.options.onCover?.(bookId, slim.cover);
  }

  /** Fetches fb2 books ahead in the background. The latest request goes first; old ones fall off. */
  prepare(bookIds: readonly string[]): void {
    this.upcoming = [...new Set([...bookIds, ...this.upcoming])].slice(0, MAX_UPCOMING);
    if (this.preparing) return;
    this.preparing = true;
    void this.prepareNext().finally(() => (this.preparing = false));
  }

  private async prepareNext(): Promise<void> {
    for (let id = this.upcoming.shift(); id !== undefined; id = this.upcoming.shift()) {
      const key = `${id}.fb2`;
      const stored = (await this.cache.has(key + SLIM_SUFFIX)) || (await this.cache.has(key));
      // A failure here is not the reader's problem: opening the book will try again and report it.
      if (!stored) await this.store(key, id, 'fb2').catch(() => {});
    }
  }

  private async openStored(key: string): Promise<BookDownload | null> {
    const slim = await this.cache.open(key + SLIM_SUFFIX);
    if (slim) return { ...slim, gzipped: true };
    const original = await this.cache.open(key);
    return original && { ...original, gzipped: false };
  }

  /** One download per book, however many readers wait for it. It goes on if they all leave. */
  private store(key: string, bookId: string, format: BookFormat): Promise<void> {
    let job = this.pending.get(key);
    if (!job) {
      job = this.download(key, bookId, format).finally(() => this.pending.delete(key));
      this.pending.set(key, job);
    }
    return job;
  }

  private async download(key: string, bookId: string, format: BookFormat): Promise<void> {
    const startedAt = performance.now();
    let sources = this.sources(format);
    let lastError: unknown;
    for (let attempt = 0; attempt < BODY_ATTEMPTS; attempt++) {
      const res = await this.request(bookId, format, sources);
      if (!res.body) throw new UpstreamError('Catalog returned an empty book');
      try {
        const size = await this.cache.save(key, res.body, AbortSignal.timeout(BODY_TIMEOUT_MS));
        this.logger.info({ bookId, format, from: new URL(res.url || this.baseUrl).host, size, ms: Math.round(performance.now() - startedAt) }, 'book downloaded');
        if (format === 'fb2' && size <= MAX_SLIM_SOURCE_BYTES) await this.slimming.run(() => this.slim(key, bookId));
        return;
      } catch (err) {
        if (DISK_ERRORS.has((err as NodeJS.ErrnoException).code ?? '')) {
          this.logger.error({ err, bookId }, 'book cache is not writable');
          return;
        }
        lastError = err;
        sources = [...sources].reverse(); // the transfer broke: start with the other source
      }
    }
    throw new UpstreamError(`Book download failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }

  /** Replaces the stored original with its light version. Any trouble leaves the original in place. */
  private async slim(key: string, bookId: string): Promise<void> {
    try {
      const original = await this.cache.read(key);
      const slim = await slimFb2(original);
      if (!slim) return;
      if (slim.cover) await this.options.onCover?.(bookId, slim.cover);
      if (slim.document.length >= original.length) return;
      await this.cache.save(key + SLIM_SUFFIX, slim.document);
      await this.cache.remove(key);
    } catch (err) {
      this.logger.warn({ err, key }, 'book kept as downloaded');
    }
  }

  private sources(format: BookFormat): URL[] {
    // The mirror was checked for fb2 only; other formats are converted by each site on its own.
    return format === 'fb2' ? [this.baseUrl, ...this.mirrors] : [this.baseUrl];
  }

  private async request(bookId: string, format: BookFormat, sources: readonly URL[]): Promise<Response> {
    try {
      return await hedge(
        sources.map((source) => async (signal: AbortSignal) => this.ensureBook(await this.client.get(new URL(`/b/${bookId}/${format}`, source), signal))),
        this.hedgeAfterMs,
        (late) => void late.body?.cancel().catch(() => {}),
      );
    } catch (err) {
      const errors = err instanceof AggregateError ? (err.errors as unknown[]) : [err];
      // The catalog itself decides whether a book exists; a mirror may just lack it.
      throw errors[sources.indexOf(this.baseUrl)] ?? errors[0];
    }
  }

  private ensureBook(res: Response): Response {
    const isPage = res.headers.get('content-type')?.toLowerCase().startsWith('text/html') ?? false;
    if (res.ok && !isPage) return res;
    res.body?.cancel().catch(() => {});
    // For a removed or blocked book the catalog answers 200 with a web page.
    if (res.status === 404 || res.ok) throw new NotFoundError('Not found in catalog');
    throw new UpstreamError(`Catalog responded ${res.status}`);
  }
}
