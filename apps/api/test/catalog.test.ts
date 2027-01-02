import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CatalogClient } from '../src/modules/catalog/catalog.client';
import { createTestContext } from './helpers';

type Handler = (url: URL) => Response | Promise<Response>;
let handler: Handler = () => new Response('not set', { status: 500 });
const calls: string[] = [];
let lastSignal: AbortSignal | undefined;
const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  calls.push(url.toString());
  lastSignal = init?.signal ?? undefined;
  return handler(url);
}) as typeof fetch;

const ctx = await createTestContext({ fetch: fakeFetch });
afterAll(() => ctx.close());
beforeEach(() => {
  calls.length = 0;
});

describe('CatalogClient', () => {
  const client = new CatalogClient(['flibusta.is'], fakeFetch, 1_000, 2, 0);

  it('refuses hosts outside the allow-list', async () => {
    await expect(client.get(new URL('http://169.254.169.254/latest'))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(calls).toEqual([]);
  });

  it('refuses non-default ports on allowed hosts', async () => {
    await expect(client.get(new URL('https://flibusta.is:8443/opds'))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(client.get(new URL('http://flibusta.is:22/x'))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(calls).toEqual([]);
  });

  it('accepts an explicit default port', async () => {
    handler = () => new Response('ok');
    await expect(client.get(new URL('https://flibusta.is:443/opds'))).resolves.toBeInstanceOf(Response);
  });

  it('refuses redirects to foreign hosts', async () => {
    handler = () => new Response(null, { status: 302, headers: { location: 'http://evil.test/x' } });
    await expect(client.get(new URL('https://flibusta.is/b/1/fb2'))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('does not abort the body stream once headers have arrived', async () => {
    handler = () => new Response('ok');
    await new CatalogClient(['flibusta.is'], fakeFetch, 20, 0, 0).get(new URL('https://flibusta.is/b/1/fb2'));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(lastSignal?.aborted).toBe(false);
  });

  it('retries on 5xx and then succeeds', async () => {
    let n = 0;
    handler = () => (++n < 3 ? new Response('down', { status: 503 }) : new Response('ok'));
    const res = await client.get(new URL('https://flibusta.is/opds'));
    expect(await res.text()).toBe('ok');
    expect(calls).toHaveLength(3);
  });
});

describe('CatalogClient rate limits', () => {
  it('tries again after 429', async () => {
    let n = 0;
    handler = () => (++n === 1 ? new Response('slow down', { status: 429 }) : new Response('ok'));
    const res = await new CatalogClient(['flibusta.is'], fakeFetch, 1_000, 1, 1).get(new URL('https://flibusta.is/b/1/fb2'));
    expect(await res.text()).toBe('ok');
  });
});

describe('catalog routes', () => {
  it('proxies OPDS search and caches it', async () => {
    handler = () => new Response('<feed/>', { headers: { 'content-type': 'application/atom+xml' } });
    const first = await ctx.client().get('/api/catalog/search?q=Tolstoy');
    expect(first.status).toBe(200);
    expect(await first.text()).toBe('<feed/>');
    expect(calls[0]).toBe('https://flibusta.is/opds/search?searchType=books&searchTerm=Tolstoy');
    await ctx.client().get('/api/catalog/search?q=tolstoy');
    expect(calls).toHaveLength(1);
  });

  it('streams a book download', async () => {
    handler = () => new Response('BOOK', { headers: { 'content-type': 'application/zip' } });
    const res = await ctx.client().get('/api/catalog/book/123/fb2');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe('4');
    expect(await res.text()).toBe('BOOK');
  });

  it('serves a book opened before without asking the catalog again', async () => {
    handler = () => new Response('BOOK', { headers: { 'content-type': 'application/zip' } });
    await (await ctx.client().get('/api/catalog/book/130/fb2')).text();
    calls.length = 0;
    handler = () => new Response('down', { status: 503 });
    const again = await ctx.client().get('/api/catalog/book/130/fb2');
    expect(again.status).toBe(200);
    expect(await again.text()).toBe('BOOK');
    expect(calls).toEqual([]);
  });

  it('reports a web page instead of a file as a missing book and does not cache it', async () => {
    handler = () => new Response('<html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    expect((await ctx.client().get('/api/catalog/book/131/fb2')).status).toBe(404);
    handler = () => new Response('BOOK', { headers: { 'content-type': 'application/zip' } });
    expect((await ctx.client().get('/api/catalog/book/131/fb2')).status).toBe(200);
  });

  it('does not forward Content-Length of an encoded upstream body', async () => {
    handler = () =>
      new Response('BOOK', { headers: { 'content-type': 'application/zip', 'content-encoding': 'gzip', 'content-length': '2' } });
    const res = await ctx.client().get('/api/catalog/book/124/fb2');
    expect(res.headers.get('content-length')).not.toBe('2');
    expect(await res.text()).toBe('BOOK');
  });

  it('marks proxied files as non-sniffable and sandboxed', async () => {
    handler = () => new Response('BOOK', { headers: { 'content-type': 'application/zip' } });
    const res = await ctx.client().get('/api/catalog/book/125/fb2');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toMatch(/sandbox/);
    expect(res.headers.get('content-disposition')).toMatch(/attachment/);
  });

  it('rejects non-image upstream content on the image route', async () => {
    handler = () => new Response('<script>', { headers: { 'content-type': 'text/html' } });
    const res = await ctx.client().get(`/api/catalog/image?src=${encodeURIComponent('https://static.flibusta.is/i/2/x.jpg')}`);
    expect(res.status).toBe(502);
  });

  it('validates book id and format', async () => {
    expect((await ctx.client().get('/api/catalog/book/abc/fb2')).status).toBe(400);
    expect((await ctx.client().get('/api/catalog/book/1/exe')).status).toBe(400);
  });

  it('serves a light gzipped book, unpacked for clients without gzip', async () => {
    const xml = `<?xml version="1.0"?><FictionBook><body><p>${'Text. '.repeat(50)}</p></body><binary id="x">${'A'.repeat(5000)}</binary><binary id="y">${'B'.repeat(5000)}</binary></FictionBook>`;
    handler = () => new Response(xml, { headers: { 'content-type': 'application/fb2' } });
    const plain = await ctx.client().get('/api/catalog/book/140/fb2');
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(await plain.text()).not.toContain('BBBB');
    const packed = await ctx.client().get('/api/catalog/book/140/fb2', { 'accept-encoding': 'gzip, br' });
    expect(packed.headers.get('content-encoding')).toBe('gzip');
    expect(packed.headers.get('vary')).toMatch(/accept-encoding/i);
    expect(gunzipSync(Buffer.from(await packed.arrayBuffer())).toString()).toContain('Text. Text.');
  });

  const png = (width: number) => sharp({ create: { width, height: width * 1.5, channels: 3, background: '#252' } }).png().toBuffer();
  const pngResponse = (bytes: Buffer) => new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/png' } });
  const coverOf = (id: number) => `/api/catalog/image?src=${encodeURIComponent(`https://flibusta.is/i/${id % 100}/${id}/cover.jpg`)}`;
  const nothing = () => new Response('', { status: 404 });

  it('turns covers into small WebP once', async () => {
    const image = await png(1000);
    handler = () => pngResponse(image);
    const res = await ctx.client().get(coverOf(141));
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).width).toBe(480);
    calls.length = 0;
    expect((await ctx.client().get(coverOf(141))).status).toBe(200);
    expect(calls).toEqual([]);
  });

  const bookWith = (binary: string) =>
    new Response(`<?xml version="1.0"?><FictionBook><body><p>Text</p></body>${binary}</FictionBook>`, { headers: { 'content-type': 'application/fb2' } });

  it('takes a cover the catalog keeps under another name from the book itself', async () => {
    const image = (await png(100)).toString('base64');
    handler = (url) => (url.pathname === '/b/143/fb2' ? bookWith(`<binary id="img_12" content-type="image/png">${image}</binary>`) : nothing());
    expect((await ctx.client().get(coverOf(143))).status).toBe(200);
  });

  it('prepares books ahead and validates the request', async () => {
    handler = () => new Response('BOOK', { headers: { 'content-type': 'application/zip' } });
    expect((await ctx.client().post('/api/catalog/prepare', { ids: ['150'] })).status).toBe(204);
    for (const ids of [[], ['../x'], Array.from({ length: 9 }, () => '1')]) {
      expect((await ctx.client().post('/api/catalog/prepare', { ids })).status).toBe(400);
    }
  });

  it('remembers that a book has no cover', async () => {
    handler = (url) => (url.pathname.startsWith('/b/') ? bookWith('') : nothing());
    expect((await ctx.client().get(coverOf(142))).status).toBe(404);
    calls.length = 0;
    expect((await ctx.client().get(coverOf(142))).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('has the cover of an opened book ready', async () => {
    const image = (await png(200)).toString('base64');
    handler = () => bookWith(`<binary id="a.png" content-type="image/png">${image}</binary>`);
    await (await ctx.client().get('/api/catalog/book/144/fb2')).text();
    handler = nothing;
    calls.length = 0;
    expect((await ctx.client().get(coverOf(144))).status).toBe(200);
    expect(calls).toEqual([]);
  });

  it('does not count covers and local search against the general limit', async () => {
    const client = ctx.client();
    const from = { 'x-forwarded-for': '203.0.113.77' };
    for (let i = 0; i < 130; i++) await client.get('/api/catalog/books?q=x', from);
    expect((await client.get('/api/health', from)).status).toBe(200);
  });

  it('serves images only from allowed hosts and with image extensions', async () => {
    handler = () => new Response('IMG', { headers: { 'content-type': 'image/jpeg' } });
    const ok = await ctx.client().get(`/api/catalog/image?src=${encodeURIComponent('https://static.flibusta.is/i/1/cover.jpg')}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toMatch(/max-age=604800/);
    const foreign = await ctx.client().get(`/api/catalog/image?src=${encodeURIComponent('https://evil.test/a.jpg')}`);
    expect(foreign.status).toBe(400);
    const notImage = await ctx.client().get(`/api/catalog/image?src=${encodeURIComponent('https://flibusta.is/b/1/fb2')}`);
    expect(notImage.status).toBe(400);
  });

  it('maps upstream 404 to NOT_FOUND', async () => {
    handler = () => new Response('nope', { status: 404 });
    const res = await ctx.client().get('/api/catalog/book/5/epub');
    expect(res.status).toBe(404);
  });
});
