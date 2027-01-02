import { createElement, lazy, useState, type ComponentType } from 'react';
import { loadWithReload } from './loadWithReload';

type PageModule = { default: ComponentType };

export interface LazyPage {
  (): React.ReactElement;
  /** Fetches the page's code ahead. A failure is silent: opening the page will try again. */
  preload(): Promise<void>;
}

/**
 * A page in its own chunk that renders at once when its code is already here. Plain React.lazy
 * suspends even then, and React keeps a shown fallback for at least 300 ms.
 */
export function lazyPage(importPage: () => Promise<PageModule>): LazyPage {
  let ready: ComponentType | null = null;
  const remember = (module: PageModule): PageModule => {
    ready = module.default;
    return module;
  };
  const Suspending = lazy(() => loadWithReload(importPage).then(remember));

  function Page() {
    // Fixed for the life of this page: switching the component type would remount it.
    const [component] = useState<ComponentType>(() => ready ?? Suspending);
    return createElement(component);
  }
  Page.preload = () => importPage().then(remember).then(() => undefined, () => undefined);
  return Page;
}
