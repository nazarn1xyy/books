const KEY_PREFIX = 'scroll-pos-';

/** Scroll position of each page for this browser tab; survives a reload. */
export const ScrollMemory = {
  read(page: string): number {
    const saved = Number(sessionStorage.getItem(KEY_PREFIX + page));
    return Number.isFinite(saved) ? Math.max(0, saved) : 0;
  },
  write(page: string, top: number): void {
    try {
      sessionStorage.setItem(KEY_PREFIX + page, String(Math.round(top)));
    } catch {
      // Storage full or blocked: the position is simply not remembered.
    }
  },
};
