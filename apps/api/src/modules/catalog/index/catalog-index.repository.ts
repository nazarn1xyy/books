import { desc, eq, sql } from 'drizzle-orm';
import type { CatalogBook } from '@libify/shared';
import type { Database } from '../../../core/db';
import { catalogBooks } from '../../../db/schema';
import { normalizeSearchText, toPrefixQuery } from './search-text';

const CANDIDATES = 300;
const EXACT_TITLES = 50;
const RESULTS = 40;

export interface CatalogCandidate extends CatalogBook {
  titleKey: string;
  downloads: number;
}

const columns = {
  id: catalogBooks.id,
  title: catalogBooks.title,
  author: catalogBooks.author,
  titleKey: catalogBooks.titleKey,
  downloads: catalogBooks.downloads,
};

/** Popularity first, lifted by how well the title itself matches the query. */
export function rankCandidates(query: string, candidates: readonly CatalogCandidate[]): CatalogCandidate[] {
  const words = query.split(' ');
  const score = ({ titleKey, downloads }: CatalogCandidate): number => {
    const popularity = Math.log(1 + downloads);
    if (titleKey === query) return popularity + 8;
    if (titleKey.startsWith(query)) return popularity + 3;
    const titleWords = titleKey.split(' ');
    return words.every((w) => titleWords.some((t) => t.startsWith(w))) ? popularity + 1.5 : popularity;
  };
  const unique = new Map(candidates.map((c) => [c.id, c]));
  return [...unique.values()].map((c) => ({ c, s: score(c) })).sort((a, b) => b.s - a.s).map(({ c }) => c);
}

/** Search in our own copy of the catalog (see CatalogImporter): milliseconds instead of Flibusta's seconds. */
export class CatalogIndexRepository {
  constructor(private readonly db: Database) {}

  async search(text: string): Promise<CatalogBook[]> {
    const query = normalizeSearchText(text);
    if (!query) return [];
    const [matching, exact] = await Promise.all([
      // The importer writes books most popular first and a bitmap scan reads them in that order, so
      // the limit keeps the popular ones without sorting tens of thousands of matches of a short word.
      this.db.select(columns).from(catalogBooks).where(sql`${catalogBooks.search} @@ ${toPrefixQuery(query)}::tsquery`).limit(CANDIDATES),
      this.db.select(columns).from(catalogBooks).where(eq(catalogBooks.titleKey, query)).orderBy(desc(catalogBooks.downloads)).limit(EXACT_TITLES),
    ]);
    const rows = [...matching, ...exact].map((row) => ({ ...row, id: String(row.id) }));
    return rankCandidates(query, rows)
      .slice(0, RESULTS)
      .map(({ id, title, author }) => ({ id, title, author }));
  }
}
