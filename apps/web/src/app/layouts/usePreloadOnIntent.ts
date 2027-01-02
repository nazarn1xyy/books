import { useEffect } from 'react';
import { savesData } from '@/shared/lib/savesData';

/** A pointer passing over a card is not interest; one that stays this long usually clicks. */
const DWELL_MS = 120;
const BOOK = 'a[href^="/reader/"], [data-book-id]';

function bookIdAt(target: EventTarget | null): string | null {
  const el = target instanceof Element ? target.closest<HTMLElement>(BOOK) : null;
  return el?.dataset.bookId ?? el?.getAttribute('href')?.match(/^\/reader\/([^/?]+)/)?.[1] ?? null;
}

const loader = () => import('@/shared/catalog/bookLoader');

/**
 * Starts opening a book before the click. A press reads it from this device (harmless when it turns
 * out to be a scroll); resting a mouse on the link also downloads it.
 */
export function usePreloadOnIntent(): void {
  useEffect(() => {
    let timer = 0;
    const onPointerDown = (event: PointerEvent) => {
      const id = bookIdAt(event.target);
      if (id) loader().then(({ warmBook }) => warmBook(id)).catch(() => {});
    };
    const onPointerOver = (event: PointerEvent) => {
      window.clearTimeout(timer);
      if (event.pointerType !== 'mouse' || savesData()) return;
      const id = bookIdAt(event.target);
      if (!id) return;
      timer = window.setTimeout(() => {
        loader().then(({ preloadBooks }) => preloadBooks([id], () => false)).catch(() => {});
      }, DWELL_MS);
    };
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('pointerover', onPointerOver, { passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointerover', onPointerOver);
    };
  }, []);
}
