import { z } from 'zod';
import { BOOK_FORMATS, CATALOG_PREPARE_MAX } from './constants';

export type BookFormat = (typeof BOOK_FORMATS)[number];

export const catalogSearchQuerySchema = z.object({ q: z.string().trim().min(1).max(200) });
export const catalogBookParamsSchema = z.object({
  id: z.string().regex(/^\d{1,10}$/),
  format: z.enum(BOOK_FORMATS),
});
/** Books the reader is looking at: the server fetches them ahead. */
export const catalogPrepareSchema = z.object({ ids: z.array(z.string().regex(/^\d{1,10}$/)).min(1).max(CATALOG_PREPARE_MAX) });
export const catalogImageQuerySchema = z.object({ src: z.string().min(1).max(2048) });

export interface CatalogBook {
  id: string;
  title: string;
  author: string;
}
export interface CatalogBooksResponse {
  /** Best matches first. Empty also when the local catalog has not been imported yet. */
  books: CatalogBook[];
}

export const aiSummarizeRequestSchema = z.object({ text: z.string().trim().min(1).max(20_000) });
export interface AiSummarizeResponse {
  summary: string;
}
export interface AiStatusResponse {
  enabled: boolean;
}
