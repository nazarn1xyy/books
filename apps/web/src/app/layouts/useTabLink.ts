import { useEffect, type MouseEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { scrollPageToTop, type PageLocationState } from '@/shared/lib/pageScroll';
import { tabMemory } from '@/shared/lib/tabMemory';

const RESTORE: PageLocationState = { restoreScroll: true };

/**
 * Tab buttons work as in native apps: a tab opens the way it was left (search, scroll position), and
 * tapping the current tab scrolls it to the top.
 */
export function useTabLink() {
  const { pathname, search } = useLocation();
  useEffect(() => tabMemory.remember(pathname, search), [pathname, search]);

  return (to: string) => ({
    to: { pathname: to, search: tabMemory.searchOf(to) },
    state: RESTORE,
    onClick: (event: MouseEvent) => {
      if (pathname !== to || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      scrollPageToTop();
    },
  });
}
