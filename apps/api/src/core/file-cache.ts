import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

export interface CachedFile {
  size: number;
  body: ReadableStream<Uint8Array>;
}

const TMP_SUFFIX = '.tmp';
/** Pruning goes below the limit, so it does not run again on the very next file. */
const PRUNE_TO = 0.9;

/**
 * Files on disk, least recently opened removed first. They appear only once complete (temp file +
 * rename), so a reader never gets half a book.
 */
export class FileCache {
  private totalBytes: Promise<number> | null = null;

  constructor(
    private readonly dir: string,
    private readonly maxBytes: number,
  ) {}

  /** The stored file, or null when it is not cached (or the disk is unreadable). */
  async open(key: string): Promise<CachedFile | null> {
    try {
      const handle = await open(this.pathOf(key), 'r');
      const { size } = await handle.stat();
      const now = new Date();
      await utimes(this.pathOf(key), now, now).catch(() => {});
      // The stream owns the handle: pruning the file meanwhile cannot break this download.
      const stream = handle.createReadStream({ highWaterMark: 256 * 1024 });
      return { size, body: Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array> };
    } catch {
      return null;
    }
  }

  async has(key: string): Promise<boolean> {
    return (await stat(this.pathOf(key)).catch(() => null)) !== null;
  }

  async read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true }); // the running total is corrected by the next prune
  }

  async save(key: string, body: ReadableStream<Uint8Array> | Uint8Array, signal?: AbortSignal): Promise<number> {
    await this.init();
    const tmp = path.join(this.dir, `${randomUUID()}${TMP_SUFFIX}`);
    try {
      if (body instanceof Uint8Array) await writeFile(tmp, body);
      else await pipeline(Readable.fromWeb(body as unknown as NodeReadableStream), createWriteStream(tmp), { signal });
      const { size } = await stat(tmp);
      if (size === 0) throw new Error('Empty body');
      await rename(tmp, this.pathOf(key));
      await this.grow(size);
      return size;
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }

  private pathOf(key: string): string {
    if (!/^[a-z0-9]+(\.[a-z0-9]+)+$/.test(key)) throw new Error(`Invalid cache key: ${key}`);
    return path.join(this.dir, key);
  }

  private init(): Promise<number> {
    this.totalBytes ??= (async () => {
      await mkdir(this.dir, { recursive: true });
      // Leftovers of downloads cut short by a restart.
      for (const name of await readdir(this.dir)) {
        if (name.endsWith(TMP_SUFFIX)) await rm(path.join(this.dir, name), { force: true });
      }
      return (await this.list()).reduce((sum, file) => sum + file.size, 0);
    })().catch((err: unknown) => {
      this.totalBytes = null; // try again with the next file
      throw err;
    });
    return this.totalBytes;
  }

  /** Updates are chained, so files finishing at the same moment are all counted. */
  private async grow(bytes: number): Promise<void> {
    this.totalBytes = this.init().then((before) => {
      const total = before + bytes;
      return total > this.maxBytes ? this.prune() : total;
    });
    try {
      await this.totalBytes;
    } catch {
      this.totalBytes = null; // the file is stored; count again next time
    }
  }

  private async prune(): Promise<number> {
    const files = (await this.list()).sort((a, b) => a.usedAt - b.usedAt);
    let total = files.reduce((sum, file) => sum + file.size, 0);
    for (const file of files) {
      if (total <= this.maxBytes * PRUNE_TO) break;
      await rm(file.path, { force: true });
      total -= file.size;
    }
    return total;
  }

  private async list(): Promise<Array<{ path: string; size: number; usedAt: number }>> {
    const files = [];
    for (const name of await readdir(this.dir)) {
      if (name.endsWith(TMP_SUFFIX)) continue;
      const file = path.join(this.dir, name);
      const info = await stat(file).catch(() => null);
      if (info?.isFile()) files.push({ path: file, size: info.size, usedAt: info.mtimeMs });
    }
    return files;
  }
}
