import { Readable } from 'node:stream';
import { sql } from 'drizzle-orm';
import { pino } from 'pino';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CatalogImporter, type DumpName } from '../src/modules/catalog/index/catalog-importer';
import { parseInsert, readDumpRows } from '../src/modules/catalog/index/mysql-dump';
import { normalizeSearchText, toPrefixQuery } from '../src/modules/catalog/index/search-text';
import { createTestContext } from './helpers';

const book = (id: number, title: string, downloads: number, { type = 'fb2', deleted = '0' } = {}) =>
  `(${id},100,'2007-06-20 12:24:00','${title}','','ru',0,'','${type}','',0,'${deleted}','1.0','x',${downloads},'','m${id}','2026-12-26 07:40:31','',1,0,0)`;
const DUMPS: Record<DumpName, string> = {
  libbook: [
    '-- comment',
    `INSERT INTO \`libbook\` VALUES ${book(1, 'Гарри Поттер и философский камень', 100)},${book(2, 'Кобзар', 50)};`,
    `INSERT INTO \`libbook\` VALUES ${book(3, 'П\\\'ять (збірка)', 5)},${book(4, 'Ёлка', 7)},${book(5, 'Скан', 9, { type: 'pdf' })},${book(6, 'Удалённая', 9, { deleted: '1' })},${book(7, 'Гарри', 1)};`,
  ].join('\n'),
  libavtor: 'INSERT INTO `libavtor` VALUES (1,10,1),(2,11,2),(2,12,1),(3,11,1);',
  libavtorname:
    "INSERT INTO `libavtorname` VALUES (10,'Джоан','Кэтлин','Роулинг','',0,'','','',0),(11,'Тарас','','Шевченко','',0,'','','',0),(12,'','','','Редактор',0,'','','',0);",
};
const source = (dumps = DUMPS) => async (name: DumpName) => Readable.from([dumps[name]]);

const ctx = await createTestContext();
const client = postgres(process.env.TEST_DATABASE_URL!, { max: 1, onnotice: () => {} });
const importer = new CatalogImporter(client, pino({ level: 'silent' }), 3);
afterAll(async () => {
  await ctx.db.execute(sql`truncate table catalog_books`);
  await client.end();
  await ctx.close();
});

const search = async (q: string) => {
  const res = await ctx.client().get(`/api/catalog/books?q=${encodeURIComponent(q)}`);
  expect(res.status).toBe(200);
  return (await res.json()).books as Array<{ id: string; title: string; author: string }>;
};
const ids = async (q: string) => (await search(q)).map((b) => b.id);

describe('parseInsert', () => {
  it('reads strings with quotes, escapes, commas and brackets', () => {
    expect([...parseInsert(`INSERT INTO \`t\` VALUES (1,'a\\'b, (c)','x''y','\\\\',NULL,-2.5),(2,'','','','','');`)]).toEqual([
      ['1', "a'b, (c)", "x'y", '\\', '', '-2.5'],
      ['2', '', '', '', '', ''],
    ]);
  });
  it('rejects a cut line', () => {
    expect(() => [...parseInsert("INSERT INTO `t` VALUES (1,'abc")]).toThrow(/Unterminated/);
  });
});

describe('readDumpRows', () => {
  it('splits lines on \\n only, wherever the chunks are cut', async () => {
    const bytes = Buffer.from("-- x\nINSERT INTO `t` VALUES (1,'до\u2028после');\n\nINSERT INTO `t` VALUES (2,'ї\r');");
    const chunks = Array.from({ length: Math.ceil(bytes.length / 7) }, (_, i) => bytes.subarray(i * 7, i * 7 + 7));
    const rows: string[][] = [];
    for await (const row of readDumpRows(Readable.from(chunks))) rows.push(row);
    expect(rows).toEqual([['1', 'до\u2028после'], ['2', 'ї\r']]);
  });
});

describe('search text', () => {
  it('has one form for spelling variants', () => {
    expect(normalizeSearchText('  Зелёная  МИЛЯ! «п’ять»')).toBe('зеленая миля пять');
  });
  it('builds a query that cannot break out of its quotes', () => {
    expect(toPrefixQuery(normalizeSearchText("гарри' | !пот:* а"))).toBe("'гарри':* & 'пот':* & 'а'");
  });
});

describe('catalog index', () => {
  it('is empty before the first import', async () => {
    expect(await search('Кобзар')).toEqual([]);
  });

  describe('after an import', () => {
    beforeAll(() => importer.run(source()).then(() => undefined));

    it('finds books by title, author, both, and unfinished words', async () => {
      expect(await search('кобзар')).toEqual([{ id: '2', title: 'Кобзар', author: 'Редактор, Шевченко Тарас' }]);
      expect(await ids('шевченко')).toEqual(['2', '3']);
      expect(await ids('роулинг камень')).toEqual(['1']);
      expect(await ids('гарри пот')).toEqual(['1']);
    });

    it('ignores ё/е, apostrophes and case', async () => {
      expect(await ids('елка')).toEqual(['4']);
      expect(await ids("П'ЯТЬ")).toEqual(['3']);
    });

    it('puts an exact title above a more popular partial match', async () => {
      expect(await ids('гарри')).toEqual(['7', '1']);
    });

    it('leaves out deleted books and other formats', async () => {
      expect(await ids('скан')).toEqual([]);
      expect(await ids('удаленная')).toEqual([]);
    });

    it('survives queries made of punctuation only', async () => {
      expect(await ids("'!&|")).toEqual([]);
    });

    it('can be repeated, and keeps the current catalog when a dump is broken', async () => {
      await importer.run(source());
      await expect(importer.run(source({ ...DUMPS, libbook: `INSERT INTO \`libbook\` VALUES ${book(9, 'Одна', 1)};` }))).rejects.toThrow(/Only 1 books/);
      await expect(importer.run(source({ ...DUMPS, libavtor: 'INSERT INTO `libavtor` VALUES (1,' }))).rejects.toThrow();
      expect(await ids('кобзар')).toEqual(['2']);
    });
  });
});
