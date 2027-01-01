const MAX_WORDS = 10;

/**
 * One form for indexing and for queries: lower case, ё = е, apostrophes dropped (п'ять = пять),
 * everything that is not a letter or a digit separates words.
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/&[a-z]+;|&#\d+;/g, ' ')
    .replace(/ё/g, 'е')
    .replace(/['’ʼ`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** `'гарри':* & 'пот':*` — every word must match, the reader may still be typing any of them. */
export function toPrefixQuery(normalized: string): string {
  return normalized
    .split(' ')
    .filter(Boolean)
    .slice(0, MAX_WORDS)
    .map((word) => (word.length > 1 ? `'${word}':*` : `'${word}'`)) // one letter would match half the catalog
    .join(' & ');
}
