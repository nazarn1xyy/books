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
/** The catalog has no cover and the mirror could not be asked: look again soon. */
const UNSURE_TTL_MS = 10 * 60_000;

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

  constructor(
    private readonly client: CatalogClient,
    private readonly cache: FileCache,
    private readonly baseUrl: URL,
    private readonly mirrors: readonly URL[],
    private readonly logger: Logger,
  ) {}

  async get(src: string): Promise<CoverImage> {
    const url = this.parse(src);
    const key = `${createHash('sha1').update(url.href).digest('hex')}.webp`;
    const cached = await this.cache.open(key);
    if (cached) return { ...cached, type: 'image/webp' };
    if (this.missing.has(key)) throw new NotFoundError('No such cover');

    let job = this.pending.get(key);
    if (!job) {
      job = this.slots.run(() => this.load(url, key)).finally(() => this.pending.delete(key));
      this.pending.set(key, job);
    }
    return job;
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
    const res = await this.fetchImage(url, key);
    const original = new Uint8Array(await res.arrayBuffer());
    let thumbnail: Uint8Array<ArrayBuffer>;
    try {
      thumbnail = new Uint8Array(await makeThumbnail(original, 'webp'));
    } catch {
      // A format libvips cannot read: the browser may still show it.
      return { body: original, size: original.length, type: res.headers.get('content-type') ?? 'image/jpeg' };
    }
    await this.cache.save(key, thumbnail).catch((err: unknown) => this.logger.error({ err }, 'cover cache is not writable'));
    return { body: thumbnail, size: thumbnail.length, type: 'image/webp' };
  }

  private async fetchImage(url: URL, key: string): Promise<Response> {
    // Covers live under /i/ on both sites; the mirror also finds those not named cover.jpg.
    const onCatalog = url.host === this.baseUrl.host && url.pathname.startsWith('/i/');
    const candidates = [url, ...(onCatalog ? this.mirrors.map((m) => new URL(url.pathname, m)) : [])];
    let failure: unknown = null;
    let missingOnCatalog = false;
    for (const candidate of candidates) {
      let res: Response;
      try {
        res = await this.client.get(candidate);
      } catch (err) {
        if (err instanceof ValidationError) throw err;
        failure = err;
        continue;
      }
      if (res.status === 404) {
        await res.body?.cancel();
        if (candidate === url) missingOnCatalog = true;
        continue;
      }
      const isImage = res.headers.get('content-type')?.startsWith('image/');
      if (res.ok && isImage && Number(res.headers.get('content-length') ?? 0) <= MAX_IMAGE_BYTES) return res;
      await res.body?.cancel();
      failure = new UpstreamError('Catalog returned a non-image response');
    }
    if (failure && !missingOnCatalog) throw failure;
    this.missing.set(key, true, { ttl: failure ? UNSURE_TTL_MS : MISSING_TTL_MS });
    throw new NotFoundError('No such cover');
  }
}
