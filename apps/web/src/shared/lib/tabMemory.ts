/** What a tab showed when the reader left it, so its button brings back the same view. */
const lastSearch = new Map<string, string>();

export const tabMemory = {
  remember(pathname: string, search: string): void {
    lastSearch.set(pathname, search);
  },
  searchOf(pathname: string): string {
    return lastSearch.get(pathname) ?? '';
  },
  clear(): void {
    lastSearch.clear();
  },
};
