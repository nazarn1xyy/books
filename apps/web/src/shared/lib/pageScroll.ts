/** `location.state` of links that bring a page back as it was (tab buttons). */
export interface PageLocationState {
  restoreScroll?: boolean;
}

let current: HTMLElement | null = null;

/** Registers the scrolling area on screen; returns its removal. */
export function registerPageScroller(el: HTMLElement | null): () => void {
  current = el;
  return () => {
    if (current === el) current = null;
  };
}

/** Smoothly returns the page on screen to its top. */
export function scrollPageToTop(): void {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  current?.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
}
