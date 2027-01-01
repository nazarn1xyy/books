import { useEffect } from 'react';
import { savesData } from '@/shared/lib/savesData';

/** A pointer passing over a card is not interest; one that stays this long usually clicks. */
const DWELL_MS = 120;

/** With a mouse: starts loading a book while the pointer rests on its link, before the click. */
export function usePreloadOnHover(): void {
  useEffect(() => {
    if (savesData()) return;
    let timer = 0;
    const onPointerOver = (event: PointerEvent) => {
      window.clearTimeout(timer);
      if (event.pointerType !== 'mouse' || !(event.target instanceof Element)) return;
      const id = event.target.closest('a[href^="/reader/"]')?.getAttribute('href')?.match(/^\/reader\/(\d+)/)?.[1];
      if (!id) return;
      timer = window.setTimeout(() => {
        import('@/shared/catalog/bookLoader').then(({ preloadBooks }) => preloadBooks([id], () => false)).catch(() => {});
      }, DWELL_MS);
    };
    document.addEventListener('pointerover', onPointerOver, { passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerover', onPointerOver);
    };
  }, []);
}
