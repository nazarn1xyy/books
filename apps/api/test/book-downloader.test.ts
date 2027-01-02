import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookDownloader } from '../src/modules/catalog/book-downloader';
import { FileCache } from '../src/core/file-cache';
import { CatalogClient } from '../src/modules/catalog/catalog.client';

const MAIN = 'flibusta.is';
const MIRROR = 'flibusta.site';
const zip = (body: string | ReadableStream = 'BOOK') => new Response(body, { headers: { 'content-type': 'application/zip' } });
const page = () => new Response('<html>', { headers: { 'content-type': 'text/html' } });
const hang = (signal: AbortSignal) =>
  new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));

type Site = (signal: AbortSignal) => Response | Promise<Response>;
let dir: string;
let calls: string[];

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'libify-dl-'));
  calls = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function downloader(main: Site, mirror: Site, cacheDir = dir) {
  const fetchFn = (async (input: URL, init: RequestInit) => {
    calls.push(input.host);
    return (input.host === MAIN ? main : mirror)(init.signal!);
  }) as unknown as typeof fetch;
  return new BookDownloader(
    new CatalogClient([MAIN, MIRROR], fetchFn, 5_000, 0, 0),
    new FileCache(cacheDir, 1024 * 1024),
    new URL(`https://${MAIN}`),
    [new URL(`https://${MIRROR}`)],
    pino({ level: 'silent' }),
    { hedgeAfterMs: 20 },
  );
}
const text = async (books: BookDownloader, id = '1', format: 'fb2' | 'epub' = 'fb2') =>
  new Response((await books.open(id, format)).body).text();

describe('BookDownloader', () => {
  it('leaves the mirror alone when the catalog answers quickly', async () => {
    expect(await text(downloader(() => zip('MAIN'), () => zip('MIRROR')))).toBe('MAIN');
    expect(calls).toEqual([MAIN]);
  });

  it('opens the book from the mirror when the catalog hangs', async () => {
    expect(await text(downloader(hang, () => zip('MIRROR')))).toBe('MIRROR');
  });

  it('opens the book from the mirror when the catalog fails', async () => {
    expect(await text(downloader(() => new Response('', { status: 500 }), () => zip('MIRROR')))).toBe('MIRROR');
  });

  it('asks the mirror for fb2 only', async () => {
    const books = downloader(() => new Response('', { status: 500 }), () => zip());
    await expect(books.open('1', 'epub')).rejects.toMatchObject({ code: 'UPSTREAM_FAILED' });
    expect(calls).toEqual([MAIN]);
  });

  it('reports NOT_FOUND only when the catalog itself says so', async () => {
    await expect(downloader(page, page).open('1', 'fb2')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const down: Site = () => new Response('', { status: 500 });
    await expect(downloader(down, page).open('1', 'fb2')).rejects.toMatchObject({ code: 'UPSTREAM_FAILED' });
  });

  it('downloads once for simultaneous readers', async () => {
    const books = downloader(() => new Promise((resolve) => setTimeout(() => resolve(zip()), 10)), () => zip());
    expect(await Promise.all([text(books), text(books), text(books)])).toEqual(['BOOK', 'BOOK', 'BOOK']);
    expect(calls).toEqual([MAIN]);
  });

  it('takes the other source when the transfer breaks, and never stores half a book', async () => {
    const broken = () =>
      zip(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('HA'));
            setTimeout(() => c.error(new TypeError('terminated')), 5);
          },
        }),
      );
    expect(await text(downloader(broken, () => zip('WHOLE')))).toBe('WHOLE');
    expect(await readdir(dir)).toEqual(['1.fb2']);
  });

  it('still opens books when the disk cache is unusable', async () => {
    const file = path.join(dir, 'not-a-dir');
    await writeFile(file, '');
    expect(await text(downloader(() => zip('MAIN'), () => zip(), path.join(file, 'x')))).toBe('MAIN');
  });
});

describe('BookDownloader.prepare', () => {
  it('fetches books ahead one at a time, skips stored ones and survives failures', async () => {
    let running = 0;
    let most = 0;
    let n = 0;
    const main: Site = async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return ++n === 1 ? page() : zip();
    };
    const books = downloader(main, page);
    books.prepare(['1', '2', '3']);
    books.prepare(['3', '4']);
    await vi.waitFor(async () => expect((await readdir(dir)).sort()).toEqual(['2.fb2', '3.fb2', '4.fb2']));
    expect(most).toBe(1);
    calls.length = 0;
    books.prepare(['2', '4']);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toEqual([]);
  });
});

describe('FileCache', () => {
  const body = (n: number) => new Response('x'.repeat(n)).body!;

  it('removes the least recently opened books above the limit', async () => {
    const cache = new FileCache(dir, 100);
    await cache.save('1.fb2', body(40));
    await cache.save('2.fb2', body(40));
    await utimes(path.join(dir, '1.fb2'), new Date(2_000), new Date(2_000));
    await utimes(path.join(dir, '2.fb2'), new Date(1_000), new Date(1_000));
    await (await cache.open('2.fb2'))!.body.cancel(); // opened again: now the freshest
    await cache.save('3.fb2', body(40));
    expect((await readdir(dir)).sort()).toEqual(['2.fb2', '3.fb2']);
  });

  it('counts books saved at the same moment', async () => {
    const cache = new FileCache(dir, 100);
    await Promise.all(['1.fb2', '2.fb2', '3.fb2'].map((key) => cache.save(key, body(40))));
    expect((await readdir(dir)).length).toBe(2);
  });

  it('clears leftovers of interrupted downloads and counts existing books after a restart', async () => {
    await writeFile(path.join(dir, 'x.tmp'), 'half');
    await writeFile(path.join(dir, '1.fb2'), 'x'.repeat(90));
    await utimes(path.join(dir, '1.fb2'), new Date(1_000), new Date(1_000));
    await new FileCache(dir, 100).save('2.fb2', body(40));
    expect(await readdir(dir)).toEqual(['2.fb2']);
  });

  it('refuses keys that could leave the directory', async () => {
    expect(await new FileCache(dir, 100).open('../secret')).toBeNull();
    await expect(new FileCache(dir, 100).save('../x.fb2', body(1))).rejects.toThrow(/Invalid cache key/);
  });
});
