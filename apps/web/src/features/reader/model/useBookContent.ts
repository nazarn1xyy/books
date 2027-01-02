import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Book, Chapter } from '@/entities/book/model/types';
import { loadBook, loadedBook, type LoadedBook } from '@/shared/catalog/bookLoader';
import { addToMyBooks, getBookMetadata } from '@/shared/storage/storage';

interface BookContent {
  book: Book | null;
  fullText: string;
  pdfData: ArrayBuffer | null;
  chapters: Chapter[];
  loading: boolean;
  /** Raw failure reason; the page adds the localized prefix. */
  error: string | null;
}

const INITIAL: BookContent = { book: null, fullText: '', pdfData: null, chapters: [], loading: true, error: null };

/** Book details: what the library knows, completed by what the file says. */
function toContent(id: string, loaded: LoadedBook): BookContent {
  const { text, cover, pdfData, title, author, series, seriesNumber, chapters } = loaded;
  const existing = getBookMetadata(id);
  const book: Book = existing
    ? {
        ...existing,
        cover: cover || (existing.cover?.includes('placehold.co') ? '' : existing.cover) || '',
        series: series || existing.series,
        seriesNumber: seriesNumber || existing.seriesNumber,
      }
    : {
        id,
        title: title || '',
        author: author || '',
        cover: cover || '',
        description: '',
        genre: '',
        contentUrl: '',
        format: pdfData ? 'pdf' : 'fb2',
        series,
        seriesNumber,
      };
  return { book, fullText: text, pdfData: pdfData ?? null, chapters: chapters ?? [], loading: false, error: null };
}

/**
 * Loads a book (memory, then this device, then the catalog), merges its metadata and adds it to My
 * Books. A book already in memory is there on the first render, without an opening screen.
 */
export function useBookContent(id: string | undefined) {
  const [content, setContent] = useState<BookContent>(() => {
    const ready = loadedBook(id);
    return id && ready ? toContent(id, ready) : INITIAL;
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    const load = async () => {
      try {
        const loaded = await loadBook(id);
        if (!loaded.text && !loaded.pdfData) throw new Error('No text content available');
        if (cancelled) return;
        const next = toContent(id, loaded);
        addToMyBooks(next.book!);
        setContent((current) => (current.loading || current.book?.id !== id ? next : current));
      } catch (err) {
        if (cancelled) return;
        setContent({ ...INITIAL, loading: false, error: err instanceof Error ? err.message : 'Unknown error' });
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  const retry = useCallback(() => {
    setContent(INITIAL);
    setAttempt((n) => n + 1);
  }, []);

  const paragraphs = useMemo(() => content.fullText.split('\n\n'), [content.fullText]);
  return { ...content, paragraphs, retry };
}
