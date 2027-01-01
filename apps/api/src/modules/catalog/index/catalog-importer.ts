import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import type postgres from 'postgres';
import type { Logger } from '../../../core/logger';
import { readDumpRows } from './mysql-dump';
import { normalizeSearchText } from './search-text';

export type DumpName = 'libbook' | 'libavtor' | 'libavtorname';
/** Opens an unpacked dump. */
export type DumpSource = (name: DumpName) => Promise<Readable>;

// Column positions in Flibusta's tables.
const BOOK = { id: 0, title: 3, subtitle: 4, lang: 5, fileType: 8, deleted: 11, downloads: 14 } as const;
const BOOK_COLUMNS = 22;

const copyText = (value: string): string => value.replace(/[\\\t\n\r]/g, (ch) => (ch === '\\' ? '\\\\' : ' '));

/**
 * Loads Flibusta's public catalog dumps into `catalog_books`. The new table is built aside and
 * swapped in at the end, so search works all the time and a failed import leaves the old data.
 */
export class CatalogImporter {
  constructor(
    private readonly sql: postgres.Sql,
    private readonly logger: Logger,
    /** Fewer books than this means a broken dump: the current catalog stays. */
    private readonly minBooks = 300_000,
  ) {}

  async run(source: DumpSource): Promise<number> {
    const sql = await this.sql.reserve();
    try {
      await sql`set work_mem = '32MB'`;
      await sql`set maintenance_work_mem = '64MB'`;
      await sql`create temp table import_books (id int, title text, lang text, downloads int, title_key text, extra_key text)`;
      await sql`create temp table import_authors (book int, author int, pos int)`;
      await sql`create temp table import_names (id int, name text, name_key text)`;

      const books = await this.copy(sql, 'import_books', await source('libbook'), (row) => {
        if (row.length !== BOOK_COLUMNS) throw new Error(`libbook has ${row.length} columns, expected ${BOOK_COLUMNS}`);
        if (row[BOOK.deleted] !== '0' || row[BOOK.fileType] !== 'fb2') return null;
        const title = row[BOOK.title]!.trim();
        return [row[BOOK.id]!, title, row[BOOK.lang]!, row[BOOK.downloads]!, normalizeSearchText(title), normalizeSearchText(row[BOOK.subtitle]!)];
      });
      if (books < this.minBooks) throw new Error(`Only ${books} books in the dump, expected at least ${this.minBooks}`);
      await this.copy(sql, 'import_authors', await source('libavtor'), ([book, author, pos]) => [book!, author!, pos!]);
      await this.copy(sql, 'import_names', await source('libavtorname'), ([id, first, middle, last, nick]) => {
        const name = [last, first, middle].filter(Boolean).join(' ') || nick!;
        return [id!, name, normalizeSearchText(`${name} ${nick}`)];
      });

      await sql`analyze import_books`;
      await sql`analyze import_authors`;
      await sql`analyze import_names`;
      await sql`drop table if exists catalog_books_next`;
      await sql`create table catalog_books_next (like catalog_books including defaults)`;
      // Most popular first: CatalogIndexRepository relies on this physical order.
      await sql`
        insert into catalog_books_next (id, title, author, lang, downloads, title_key, search)
        select b.id, b.title, coalesce(a.names, ''), b.lang, b.downloads, b.title_key,
          array_to_tsvector(array(
            select distinct word from unnest(string_to_array(concat_ws(' ', b.title_key, b.extra_key, a.keys), ' ')) word where word <> ''
          ))
        from import_books b
        left join (
          select ia.book, string_agg(n.name, ', ' order by ia.pos) as names, string_agg(n.name_key, ' ') as keys
          from import_authors ia join import_names n on n.id = ia.author
          group by ia.book
        ) a on a.book = b.id
        order by b.downloads desc`;
      await sql`alter table catalog_books_next add constraint catalog_books_next_pkey primary key (id)`;
      await sql`create index catalog_books_next_search_idx on catalog_books_next using gin (search) with (fastupdate = off)`;
      await sql`create index catalog_books_next_title_idx on catalog_books_next (title_key)`;
      await sql`analyze catalog_books_next`;

      await sql`begin`;
      await sql`drop table catalog_books`;
      await sql`alter table catalog_books_next rename to catalog_books`;
      await sql`alter index catalog_books_next_pkey rename to catalog_books_pkey`;
      await sql`alter index catalog_books_next_search_idx rename to catalog_books_search_idx`;
      await sql`alter index catalog_books_next_title_idx rename to catalog_books_title_idx`;
      await sql`commit`;
      this.logger.info({ books }, 'catalog imported');
      return books;
    } catch (err) {
      await sql`rollback`.catch(() => {});
      await sql`drop table if exists catalog_books_next`.catch(() => {});
      throw err;
    } finally {
      for (const table of ['import_books', 'import_authors', 'import_names']) {
        await sql`drop table if exists ${this.sql(table)}`.catch(() => {});
      }
      sql.release();
    }
  }

  /** Streams dump rows into a table; `map` returns the columns, or null to skip the row. */
  private async copy(
    sql: postgres.ReservedSql,
    table: string,
    dump: Readable,
    map: (row: string[]) => string[] | null,
  ): Promise<number> {
    const target = await sql`copy ${this.sql(table)} from stdin`.writable();
    let count = 0;
    let chunk = '';
    try {
      for await (const row of readDumpRows(dump)) {
        const values = map(row);
        if (!values) continue;
        chunk += `${values.map(copyText).join('\t')}\n`;
        count += 1;
        if (chunk.length > 64 * 1024) {
          if (!target.write(chunk)) await once(target, 'drain');
          chunk = '';
        }
      }
      target.end(chunk);
      await finished(target);
    } catch (err) {
      // Ends the COPY on the server; without it the connection would wait for more rows forever.
      target.on('error', () => {});
      target.destroy(err as Error);
      throw err;
    }
    this.logger.info({ table, rows: count }, 'dump loaded');
    return count;
  }
}
