import { lazyPage, type LazyPage } from '@/shared/lib/lazyPage';

export const HomePage = lazyPage(() => import('@/features/home').then((m) => ({ default: m.HomePage })));
export const SearchPage = lazyPage(() => import('@/features/search').then((m) => ({ default: m.SearchPage })));
export const MyBooksPage = lazyPage(() => import('@/features/library').then((m) => ({ default: m.MyBooksPage })));
export const ReaderPage = lazyPage(() => import('@/features/reader').then((m) => ({ default: m.ReaderPage })));
export const AdminPage = lazyPage(() => import('@/features/admin').then((m) => ({ default: m.AdminPage })));

/** Code of the page being opened: requested together with the app's start instead of after it. */
export function preloadPageAt(pathname: string): void {
  const page: LazyPage | undefined = pathname.startsWith('/reader/')
    ? ReaderPage
    : { '/': HomePage, '/search': SearchPage, '/my-books': MyBooksPage, '/admin': AdminPage }[pathname];
  void page?.preload();
}

/** The pages one tap away, so switching to them never shows a loading state. */
export async function preloadAllPages(): Promise<void> {
  for (const page of [SearchPage, MyBooksPage, ReaderPage, HomePage]) await page.preload();
}
