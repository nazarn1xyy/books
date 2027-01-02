import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search as SearchIcon, X, Loader2 } from 'lucide-react';
import type { Book } from '@/entities/book/model/types';
import { BookCard } from '@/entities/book/ui/BookCard';
import { useHotkey } from '@/shared/lib/hooks/useHotkey';
import { EmptyState } from '@/shared/ui/EmptyState';
import { PageScroller } from '@/shared/ui/PageScroller';
import { BookGrid } from '@/shared/ui/BookGrid';
import { useDebouncedValue } from '@/shared/lib/hooks/useDebouncedValue';
import { useKeyboardHeight } from '@/shared/lib/hooks/useKeyboardHeight';
import { useLanguage } from '@/shared/i18n/LanguageContext';
import { MIN_SEARCH_LENGTH, useCatalogSearch } from '../model/useCatalogSearch';
import { usePreloadBooks } from '../model/usePreloadBooks';

/** Typing pause before searching: the local catalog answers at once, so results follow the typing. */
const SEARCH_DEBOUNCE_MS = 150;
const NO_BOOKS: Book[] = [];

export function SearchPage() {
    const [searchParams, setSearchParams] = useSearchParams();
    const [query, setQuery] = useState(() => searchParams.get('q') || '');
    const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS).trim();
    // The address keeps the query: "back" from a book returns to the same results.
    useEffect(() => {
        if ((searchParams.get('q') ?? '') === debouncedQuery) return;
        setSearchParams(debouncedQuery ? { q: debouncedQuery } : {}, { replace: true });
    }, [debouncedQuery, searchParams, setSearchParams]);
    const search = useCatalogSearch(debouncedQuery);
    const { isKeyboardOpen, keyboardHeight } = useKeyboardHeight();
    const { t } = useLanguage();
    const inputRef = useRef<HTMLInputElement>(null);
    useHotkey('/', (e) => {
        e.preventDefault();
        inputRef.current?.focus();
    });

    const active = debouncedQuery.length >= MIN_SEARCH_LENGTH;
    const loading = active && search.isLoading;
    const results = active ? search.books : [];
    usePreloadBooks(loading ? NO_BOOKS : results);

    return (
        <div className="flex min-h-0 flex-1 flex-col bg-app pt-statusbar">
            {/* Fixed Search Header */}
            <header className="page-header flex-shrink-0 bg-app border-b border-line px-5 pt-2 pb-4 lg:px-8 z-30">
                <div className="desktop-container">
                    <h1 className="page-title mb-3">{t('search.title')}</h1>
                    <div className="relative lg:max-w-xl">
                        <SearchIcon
                            size={20}
                            className="absolute left-4 top-1/2 -translate-y-1/2 text-muted pointer-events-none"
                            aria-hidden="true"
                        />
                        <input
                            ref={inputRef}
                            type="search"
                            inputMode="search"
                            autoComplete="off"
                            autoCorrect="off"
                            spellCheck={false}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder={t('search.placeholder')}
                            aria-label={t('search.title')}
                            className="w-full h-12 bg-surface rounded-xl pl-12 pr-12 text-fg placeholder-subtle focus:outline-none focus:ring-2 focus:ring-fg/20 transition text-base"
                        />
                        {query && (
                            <button
                                onClick={() => setQuery('')}
                                aria-label={t('common.cancel')}
                                className="absolute right-4 top-1/2 -translate-y-1/2 text-muted hover:text-fg transition-colors active:scale-95 min-w-[44px] min-h-[44px] flex items-center justify-center -mr-2"
                            >
                                <X size={20} />
                            </button>
                        )}
                    </div>
                </div>
            </header>

            {/* Scrollable Results Area */}
            <PageScroller
                className="px-5 pt-4 pb-tabbar"
                style={isKeyboardOpen ? { paddingBottom: keyboardHeight + 16 } : undefined}
                resetKey={debouncedQuery}
            >
                {loading ? (
                    <div className="appear-late flex flex-col items-center justify-center py-16">
                        <Loader2 className="animate-spin text-muted mb-4" size={32} />
                        <p className="text-muted">{t('search.searching')}</p>
                    </div>
                ) : active && search.isError ? (
                    <div className="flex flex-col items-center justify-center py-16 text-center">
                        <p className="text-muted mb-4">{t('errors.networkError')}</p>
                        <button
                            onClick={search.retry}
                            className="px-4 py-2 bg-fg/10 rounded-full text-fg text-sm hover:bg-fg/20 transition-colors"
                        >
                            {t('common.retry')}
                        </button>
                    </div>
                ) : results.length > 0 ? (
                    <BookGrid className="pb-8 desktop-container">
                        {results.map((book) => (
                            <BookCard key={book.id} book={book} size="small" showActions />
                        ))}
                    </BookGrid>
                ) : active ? (
                    <EmptyState icon={SearchIcon} text={t('search.noResults', { query: debouncedQuery })} />
                ) : (
                    <EmptyState icon={SearchIcon} text={t('search.enterQuery')} />
                )}
            </PageScroller>
        </div>
    );
}
