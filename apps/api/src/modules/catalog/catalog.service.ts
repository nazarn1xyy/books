import { LRUCache } from 'lru-cache';
import type { BookFormat, CatalogBook } from '@libify/shared';
import { NotFoundError, UpstreamError } from '../../core/errors';
import type { BookDownload, BookDownloader } from './book-downloader';
import type { CatalogClient } from './catalog.client';
import type { CoverImage, CoverService } from './cover.service';
import type { CatalogIndexRepository } from './index/catalog-index.repository';

export class CatalogService {
  private readonly searchCache = new LRUCache<string, string>({
    max: 200,
    ttl: 10 * 60_000,
    maxSize: 10 * 1024 * 1024,
    sizeCalculation: (xml) => Math.max(1, xml.length),
  });

  constructor(
    private readonly client: CatalogClient,
    private readonly index: CatalogIndexRepository,
    private readonly books: BookDownloader,
    private readonly covers: CoverService,
    private readonly baseUrl: URL,
  ) {}

  /** Search in the local copy of the catalog. */
  searchBooks(query: string): Promise<CatalogBook[]> {
    return this.index.search(query);
  }

  /** Live search on Flibusta: slow, but knows books added since the last nightly import. */
  async searchOpds(term: string): Promise<string> {
    const cacheKey = term.trim().toLowerCase();
    const cached = this.searchCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const url = new URL('/opds/search', this.baseUrl);
    url.searchParams.set('searchType', 'books');
    url.searchParams.set('searchTerm', term.trim());
    const xml = await (await this.ensureOk(await this.client.get(url))).text();
    this.searchCache.set(cacheKey, xml);
    return xml;
  }

  downloadBook(bookId: string, format: BookFormat): Promise<BookDownload> {
    return this.books.open(bookId, format);
  }

  /** Gets books ready before anyone opens them. Returns at once. */
  prepareBooks(bookIds: readonly string[]): void {
    this.books.prepare(bookIds);
  }

  image(src: string): Promise<CoverImage> {
    return this.covers.get(src);
  }

  private ensureOk(res: Response): Response {
    if (res.ok) return res;
    res.body?.cancel().catch(() => {});
    if (res.status === 404) throw new NotFoundError('Not found in catalog');
    throw new UpstreamError(`Catalog responded ${res.status}`);
  }
}
