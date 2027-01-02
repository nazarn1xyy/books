import type { BookFormat, CatalogBook, CatalogBooksResponse } from '@libify/shared';
import type { ApiClient } from './ApiClient';

export const CATALOG_ORIGIN = 'https://flibusta.is';
const BOOK_DOWNLOAD_TIMEOUT_MS = 120_000;
/** The API already tries every source; one retry covers a dropped mobile connection. */
const BOOK_DOWNLOAD_RETRIES = 1;
/**
 * The API already retries Flibusta (3 attempts x 15 s per hop), so a cold search can take ~50 s.
 * Wait for it once instead of timing out early and re-sending the same slow request.
 */
const SEARCH_TIMEOUT_MS = 90_000;

/** Image URL proxied (and cached) by our API. Accepts absolute or OPDS-relative links. */
export function catalogImageUrl(href: string): string {
  return `/api/catalog/image?src=${encodeURIComponent(new URL(href, CATALOG_ORIGIN).toString())}`;
}

/** Where the catalog keeps a book's cover (the API also finds covers stored under other names). */
export const catalogCoverUrl = (bookId: string): string => catalogImageUrl(`/i/${Number(bookId) % 100}/${bookId}/cover.jpg`);

export class CatalogApi {
  private readonly client: ApiClient;

  constructor(client: ApiClient) {
    this.client = client;
  }

  /** Our own copy of the catalog: answers in milliseconds. */
  async searchBooks(query: string): Promise<CatalogBook[]> {
    return (await this.client.get<CatalogBooksResponse>(`/catalog/books?q=${encodeURIComponent(query)}`)).books;
  }

  /** Live search on Flibusta: slow, but also knows the newest books. */
  searchOpds(query: string): Promise<string> {
    return this.client.getText(`/catalog/search?q=${encodeURIComponent(query)}`, {
      timeoutMs: SEARCH_TIMEOUT_MS,
      retries: 0,
    });
  }

  /** Asks the server to fetch these books ahead; nothing is downloaded to this device. */
  prepareBooks(ids: readonly string[]): Promise<void> {
    return this.client.post('/catalog/prepare', { ids });
  }

  downloadBook(bookId: string, format: BookFormat = 'fb2'): Promise<ArrayBuffer> {
    return this.client.getArrayBuffer(`/catalog/book/${encodeURIComponent(bookId)}/${format}`, {
      timeoutMs: BOOK_DOWNLOAD_TIMEOUT_MS,
      retries: BOOK_DOWNLOAD_RETRIES,
    });
  }
}
