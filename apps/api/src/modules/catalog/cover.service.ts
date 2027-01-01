import { createHash } from 'node:crypto';
import { LRUCache } from 'lru-cache';
import { NotFoundError, UpstreamError, ValidationError } from '../../core/errors';
import type { FileCache } from '../../core/file-cache';
import type { Logger } from '../../core/logger';
import { Semaphore } from '../../core/semaphore';
import type { CatalogClient } from './catalog.client';
import { makeThumbnail } from './thumbnail';

const IMAGE_PATH = /\.(jpe?g|png|gif|webp)$/i;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MISSING_TTL_MS = 6 * 60 * 60_000;
/** The book page could not be read: look again soon. */
const UNSURE_TTL_MS = 10 * 60_000;
/** The address the web app builds from a book id. */
const DEFAULT_COVER = /^\/i\/\d+\/(\d+)\/cover\.jpg$/;
const COVER_TAG = /<img[^>]*\ssrc="(\/i\/[^"]+)"[^>]*\balt="Cover image"/;
/** Book pages are slow: beyond this the reader gets the placeholder, and the cover next time. */
const LOOKUP_PATIENCE_MS = 2_500;
const MAX_WAITING_LOOKUPS = 30;

export interface CoverImage {
  body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>;
  type: string;
  size: number;
}

/** Catalog covers as small WebP thumbnails, made once and kept on disk. */
export class CoverService {
  private readonly pending = new Map<string, Promise<CoverImage>>();
  private readonly missing = new LRUCache<string, true>({ max: 20_000, ttl: MISSING_TTL_MS });
  /** A page of results asks for dozens of covers at once; the catalog and our CPU get a few at a time. */
  private readonly slots = new Semaphore(8);
  private readonly lookupSlots = new Semaphore(2);
  private readonly lookups = new Map<string, Promise<CoverImage | null>>();

  constructor(
    private readonly client: CatalogClient,
    private readonly cache: FileCache,
    private readonly baseUrl: URL,
    private readonly logger: Logger,
  ) {}

  async get(src: string): Promise<CoverImage> {
    const url = this.parse(src);
    const key = this.keyOf(url);
    const cached = await this.cache.open(key);
    if (cached) return { ...cached, type: 'image/webp' };
    if (this.missing.has(key)) throw new NotFoundError('No such cover');

    let job = this.pending.get(key);
    if (!job) {
      job = this.load(url, key).finally(() => this.pending.delete(key));
      this.pending.set(key, job);
    }
    return job;
  }

  /** Keeps the cover found inside a downloaded book, unless the catalog's own is already stored. */
  async remember(bookId: string, image: Uint8Array): Promise<void> {
    const key = this.keyOf(new URL(`/i/${Number(bookId) % 100}/${bookId}/cover.jpg`, this.baseUrl));
    if (await this.cache.has(key)) return;
    await this.cache.save(key, await makeThumbnail(image, 'webp'));
    this.missing.delete(key);
  }

  private keyOf(url: URL): string {
    return `${createHash('sha1').update(url.href).digest('hex')}.webp`;
  }

  private parse(src: string): URL {
    let url: URL;
    try {
      url = new URL(src, this.baseUrl);
    } catch {
      throw new ValidationError('Invalid image URL');
    }
    if (!IMAGE_PATH.test(url.pathname)) throw new ValidationError('Not an image path');
    return url;
  }

  private async load(url: URL, key: string): Promise<CoverImage> {
    const image = await this.slots.run(() => this.fetchImage(url, key));
    if (image) return image;

    const bookId = url.host === this.baseUrl.host ? DEFAULT_COVER.exec(url.pathname)?.[1] : undefined;
    const found = bookId ? await withPatience(this.lookUp(bookId, key), LOOKUP_PATIENCE_MS) : null;
    if (!bookId) this.missing.set(key, true);
    if (found) return found;
    throw new NotFoundError('No such cover');
  }

  /** Covers named otherwise: the real address is on the book's page. */
  private async lookUp(bookId: string, key: string): Promise<CoverImage | null> {
    const running = this.lookups.get(key);
    if (running) return running;
    if (this.lookups.size >= MAX_WAITING_LOOKUPS) return null; // a later view will ask again
    const job = this.readBookPage(bookId, key).finally(() => this.lookups.delete(key));
    this.lookups.set(key, job);
    return job;
  }

  private async readBookPage(bookId: string, key: string): Promise<CoverImage | null> {
    try {
      const address = await this.lookupSlots.run(async () => {
        const page = await this.client.get(new URL(`/b/${bookId}`, this.baseUrl));
        if (page.ok) return COVER_TAG.exec(await page.text())?.[1];
        await page.body?.cancel();
        if (page.status !== 404) throw new UpstreamError(`Catalog responded ${page.status}`);
      });
      const url = address ? new URL(address, this.baseUrl) : null;
      const isNew = url !== null && !DEFAULT_COVER.test(url.pathname);
      const image = isNew ? await this.slots.run(() => this.fetchImage(url, key)) : null;
      if (!image) this.missing.set(key, true);
      return image;
    } catch {
      this.missing.set(key, true, { ttl: UNSURE_TTL_MS });
      return null;
    }
  }

  /** Downloads and stores a thumbnail; null when there is no such image. */
  private async fetchImage(url: URL, key: string): Promise<CoverImage | null> {
    const res = await this.client.get(url);
    const type = res.headers.get('content-type') ?? '';
    const isImage = type.startsWith('image/') && Number(res.headers.get('content-length') ?? 0) <= MAX_IMAGE_BYTES;
    if (!res.ok || !isImage) {
      await res.body?.cancel();
      if (res.status === 404) return null;
      throw new UpstreamError('Catalog returned a non-image response');
    }
    const original = new Uint8Array(await res.arrayBuffer());
    let thumbnail: Uint8Array<ArrayBuffer>;
    try {
      thumbnail = new Uint8Array(await makeThumbnail(original, 'webp'));
    } catch {
      // A format libvips cannot read: the browser may still show it.
      return { body: original, size: original.length, type };
    }
    await this.cache.save(key, thumbnail).catch((err: unknown) => this.logger.error({ err }, 'cover cache is not writable'));
    return { body: thumbnail, size: thumbnail.length, type: 'image/webp' };
  }
}

/** The result if it comes in time, otherwise null; the work itself goes on. */
function withPatience<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<null>((resolve) => (timer = setTimeout(resolve, ms, null)));
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
