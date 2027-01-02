import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { registerPageScroller, type PageLocationState } from '@/shared/lib/pageScroll';
import { ScrollMemory } from '@/shared/lib/ScrollMemory';

/** Content may still be loading after "back": keep trying to reach the old place this long. */
const RESTORE_MS = 1_500;
const USER_INPUT = ['touchstart', 'wheel', 'keydown', 'pointerdown'] as const;

interface PageScrollerProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** A change (another tab, another search) starts the new content from the top. */
  resetKey?: string;
}

/**
 * The one scrolling area of a page. The app shell around it never moves, so the header and the tab
 * bar stay put while a finger drags the content. "Back", reload and the tab
 * buttons return to the same place.
 */
export function PageScroller({ children, className = '', style, resetKey }: PageScrollerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { pathname, state } = useLocation() as { pathname: string; state: PageLocationState | null };
  const navigationType = useNavigationType();
  /** Only how the page was opened matters, not later URL updates of the same page. */
  const returns = useRef(navigationType === 'POP' || state?.restoreScroll === true);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target = returns.current ? ScrollMemory.read(pathname) : 0;
    const save = () => ScrollMemory.write(pathname, el.scrollTop);
    el.addEventListener('scroll', save, { passive: true });
    if (target === 0) return () => el.removeEventListener('scroll', save);

    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      for (const type of USER_INPUT) el.removeEventListener(type, stop);
    };
    const restore = () => {
      if (el.scrollHeight - el.clientHeight < target) return;
      el.scrollTop = target;
      stop();
    };
    const observer = new ResizeObserver(restore);
    for (const child of el.children) observer.observe(child);
    const timer = setTimeout(stop, RESTORE_MS);
    for (const type of USER_INPUT) el.addEventListener(type, stop, { passive: true });
    restore();
    return () => {
      stop();
      el.removeEventListener('scroll', save);
    };
  }, [pathname]);

  const shownKey = useRef(resetKey);
  useLayoutEffect(() => {
    if (shownKey.current === resetKey) return;
    shownKey.current = resetKey;
    ref.current?.scrollTo(0, 0);
  }, [resetKey]);

  useEffect(() => registerPageScroller(ref.current), []);

  // Space, arrows and Page Down scroll the page without a click into it first.
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  }, []);

  // As in native lists, dragging the content puts the keyboard away. With the keyboard open iOS
  // would otherwise pan the whole app instead of scrolling the list.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const dismissKeyboard = (event: TouchEvent) => {
      const field = document.activeElement;
      if (field !== event.target && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) field.blur();
    };
    el.addEventListener('touchmove', dismissKeyboard, { passive: true });
    return () => el.removeEventListener('touchmove', dismissKeyboard);
  }, []);

  return (
    <div ref={ref} tabIndex={-1} className={`min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none ${className}`} style={style}>
      {children}
    </div>
  );
}
