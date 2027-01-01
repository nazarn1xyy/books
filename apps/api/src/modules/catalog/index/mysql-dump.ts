import type { Readable } from 'node:stream';

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', 0: '', Z: '' };

/** Rows of one `INSERT INTO ... VALUES (...),(...);` line. NULL becomes ''. */
export function* parseInsert(line: string): Generator<string[]> {
  let i = line.indexOf(' VALUES ') + ' VALUES '.length;
  while (line[i] === '(') {
    i += 1;
    const row: string[] = [];
    for (;;) {
      let value = '';
      if (line[i] === "'") {
        i += 1;
        let from = i;
        for (;;) {
          const ch = line[i];
          if (ch === undefined) throw new Error('Unterminated string in the dump');
          if (ch === '\\') {
            const next = line[i + 1] ?? '';
            value += line.slice(from, i) + (ESCAPES[next] ?? next);
            i += 2;
            from = i;
          } else if (ch === "'") {
            value += line.slice(from, i);
            i += 1;
            if (line[i] !== "'") break;
            value += "'"; // doubled quote
            i += 1;
            from = i;
          } else i += 1;
        }
      } else {
        const from = i;
        while (line[i] !== ',' && line[i] !== ')' && line[i] !== undefined) i += 1;
        value = line.slice(from, i);
        if (value === 'NULL') value = '';
      }
      row.push(value);
      if (line[i] === ',') i += 1;
      else if (line[i] === ')') break;
      else throw new Error('Unexpected end of a row in the dump');
    }
    i += 1;
    yield row;
    if (line[i] === ',') i += 1;
  }
}

/** Splits on \n only: node:readline also breaks on U+2028/U+2029, which do occur inside titles. */
async function* readLines(input: Readable): AsyncGenerator<string> {
  let parts: Buffer[] = [];
  for await (const data of input) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data as string);
    let from = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, from)) {
      parts.push(chunk.subarray(from, end));
      yield Buffer.concat(parts).toString('utf8');
      parts = [];
      from = end + 1;
    }
    parts.push(chunk.subarray(from));
  }
  yield Buffer.concat(parts).toString('utf8');
}

/** All rows of a mysqldump file, one INSERT line in memory at a time. */
export async function* readDumpRows(dump: Readable): AsyncGenerator<string[]> {
  for await (const line of readLines(dump)) {
    if (line.startsWith('INSERT INTO ')) yield* parseInsert(line);
  }
}
