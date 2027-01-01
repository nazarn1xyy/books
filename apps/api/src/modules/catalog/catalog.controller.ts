import { Hono } from 'hono';
import { catalogBookParamsSchema, catalogImageQuerySchema, catalogSearchQuerySchema } from '@libify/shared';
import { parseWith, type AppEnv, type Controller } from '../../core/http';
import type { CatalogService } from './catalog.service';

/** Upstream files are untrusted: browsers must neither sniff nor execute them. */
const UNTRUSTED_CONTENT = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
};

/**
 * Streams an upstream response from our own origin. Upstream content is untrusted, so browsers
 * must neither sniff nor execute it. Content-Length is forwarded only for unencoded bodies:
 * fetch() decodes gzip/br, so an encoded body's length no longer matches what we stream.
 */
const passthrough = (upstream: Response, cacheControl: string): Response => {
  const headers = new Headers({
    'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
    'Cache-Control': cacheControl,
    ...UNTRUSTED_CONTENT,
  });
  const length = upstream.headers.get('content-length');
  if (length && !upstream.headers.has('content-encoding')) headers.set('Content-Length', length);
  return new Response(upstream.body, { status: 200, headers });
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
      .get('/book/:id/:format', async (c) => {
        const { id, format } = parseWith(catalogBookParamsSchema, c.req.param());
        const { body, size } = await this.catalog.downloadBook(id, format);
        const headers = new Headers({
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'private, max-age=86400',
          'Content-Disposition': `attachment; filename="${id}.${format}"`,
          ...UNTRUSTED_CONTENT,
        });
        if (size !== null) headers.set('Content-Length', String(size));
        return new Response(body, { status: 200, headers });
      })
      .get('/image', async (c) => {
        const { src } = parseWith(catalogImageQuerySchema, c.req.query());
        return passthrough(await this.catalog.image(src), 'public, max-age=604800');
      });
  }
}
