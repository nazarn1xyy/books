import { createReadStream } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { createGunzip } from 'node:zlib';
import postgres from 'postgres';
import { loadConfig } from '../core/config';
import { createLogger } from '../core/logger';
import { CatalogImporter, type DumpSource } from '../modules/catalog/index/catalog-importer';

/**
 * Refreshes the local copy of the catalog. Usage: import-catalog [dir with lib.*.sql.gz]
 * Without a directory the dumps are streamed from Flibusta, which publishes them every night.
 */
const config = loadConfig();
const logger = createLogger(config);
const dir = process.argv[2];

const ATTEMPTS = 5;
const PAUSE_MS = 20_000;

/** Flibusta answers 5xx now and then; the import runs at night and can wait. */
async function download(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const problem = await fetch(url, { signal: AbortSignal.timeout(20 * 60_000) }).then(
      (res) => (res.ok && res.body ? res : `HTTP ${res.status}`),
      (err: unknown) => String(err),
    );
    if (problem instanceof Response) return problem;
    if (attempt === ATTEMPTS) throw new Error(`${url}: ${problem}`);
    logger.warn({ url, problem, attempt }, 'dump download failed, trying again');
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
}

const source: DumpSource = async (name) => {
  const file = `lib.${name}.sql.gz`;
  if (dir) return createReadStream(path.join(dir, file)).pipe(createGunzip());
  const res = await download(`https://${config.catalogHosts[0]}/sql/${file}`);
  const gunzip = createGunzip();
  const body = Readable.fromWeb(res.body as ReadableStream);
  body.on('error', (err) => gunzip.destroy(err)); // pipe() alone would leave the reader waiting forever
  return body.pipe(gunzip);
};

const sql = postgres(config.DATABASE_URL, { max: 1, onnotice: () => {} });
try {
  await new CatalogImporter(sql, logger).run(source);
} catch (err) {
  logger.error({ err }, 'catalog import failed');
  process.exitCode = 1;
} finally {
  await sql.end();
}
