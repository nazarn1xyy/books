import { createDatabase } from './src/core/db'; import { sql } from 'drizzle-orm';
import { CatalogIndexRepository } from './src/modules/catalog/index/catalog-index.repository';
const {db,close}=createDatabase(process.env.DATABASE_URL!,4); const r=new CatalogIndexRepository(db);
console.log((await db.execute(sql`select pg_size_pretty(pg_relation_size('catalog_books')) t, pg_size_pretty(pg_relation_size('catalog_books_search_idx')) gin, pg_size_pretty(pg_total_relation_size('catalog_books')) total`))[0]);
await r.search('тест');
for (const q of ['1984','Кобзар','Гарри Поттер','гарри пот','Шевченко','оруэлл 1984','по','во','а','война и мир','толстой','Ведьмак','стивен кинг оно','мастер и маргарита','тіні забутих предків','п\'ять','harry potter','зеленая миля','qwertyzz']) { const s=performance.now(); const b=await r.search(q); console.log(q.padEnd(22),(performance.now()-s).toFixed(1)+'ms',String(b.length).padStart(3), b.slice(0,4).map(x=>x.title.slice(0,32)+' — '+x.author.slice(0,18)).join(' | ')); }
await close();
