import { Hono } from 'hono';
import { catalogBookParamsSchema, catalogImageQuerySchema, catalogPrepareSchema, catalogSearchQuerySchema, type CatalogBooksResponse } from '@libify/shared';
import { parseWith, readJson, type AppEnv, type Controller } from '../../core/http';
import type { CatalogService } from './catalog.service';

/** Upstream files are untrusted: browsers must neither sniff nor execute them. */
const UNTRUSTED_CONTENT = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
};

export class CatalogController implements Controller {
  readonly basePath = '/catalog';
  readonly usesSession = false;

  constructor(private readonly catalog: CatalogService) {}

  routes(): Hono<AppEnv> {
    return new Hono<AppEnv>()
      .get('/search', async (c) => {
        const { q } = parseWith(catalogSearchQuerySchema, c.req.query());
        const xml = await this.catalog.searchOpds(q);
        return c.body(xml, 200, { 'Content-Type': 'application/atom+xml; charset=utf-8', 'Cache-Control': 'private, max-age=300' });
      })
      .get('/books', async (c) => {
        const { q } = parseWith(catalogSearchQuerySchema, c.req.query());
        const response: CatalogBooksResponse = { books: await this.catalog.searchBooks(q) };
        return c.json(response, 200, { 'Cache-Control': 'private, max-age=300' });
      })
      .get('/book/:id/:format', async (c) => {
        const { id, format } = parseWith(catalogBookParamsSchema, c.req.param());
        const { body, size, gzipped } = await this.catalog.downloadBook(id, format);
        const headers = new Headers({
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'private, max-age=86400',
          'Content-Disposition': `attachment; filename="${id}.${format}"`,
          Vary: 'Accept-Encoding',
          ...UNTRUSTED_CONTENT,
        });
        if (gzipped && !/\bgzip\b/.test(c.req.header('accept-encoding') ?? '')) {
          const plain = body?.pipeThrough(new DecompressionStream('gzip') as ReadableWritablePair<Uint8Array, Uint8Array>);
          return new Response(plain, { status: 200, headers });
        }
        if (gzipped) headers.set('Content-Encoding', 'gzip');
        if (size !== null) headers.set('Content-Length', String(size));
        return new Response(body, { status: 200, headers });
      })
      .post('/prepare', async (c) => {
        const { ids } = await readJson(c, catalogPrepareSchema);
        this.catalog.prepareBooks(ids);
        return c.body(null, 204);
      })
      .get('/image', async (c) => {
        const { src } = parseWith(catalogImageQuerySchema, c.req.query());
        const { body, size, type } = await this.catalog.image(src);
        return new Response(body, {
          status: 200,
          headers: { 'Content-Type': type, 'Content-Length': String(size), 'Cache-Control': 'public, max-age=604800', ...UNTRUSTED_CONTENT },
        });
      });
  }
}
