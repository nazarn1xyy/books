import { describe, expect, it, vi } from 'vitest';
import { cacheBook } from './bookCache';
import { loadBook, loadedBook, preloadBooks, warmBook } from './bookLoader';

describe('preloadBooks', () => {
  it('loads only catalog books missing on this device, each at most once', async () => {
    await cacheBook('11', 'text', '');
    const load = vi.fn(async (id: string) => {
      if (id === '12') throw new Error('offline');
    });
    await preloadBooks(['11', 'local-5', '12', '13'], () => false, load);
    expect(load.mock.calls.flat()).toEqual(['12', '13']);
    await preloadBooks(['12', '13'], () => false, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('stops when the reader leaves the page', async () => {
    let cancelled = false;
    const load = vi.fn(async () => {
      cancelled = true;
    });
    await preloadBooks(['21', '22'], () => cancelled, load);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('books in memory', () => {
  it('has a book ready after loading it, and keeps only the last three', async () => {
    for (const id of ['31', '32', '33', '34']) await cacheBook(id, `text ${id}`, '');
    await loadBook('31');
    expect(loadedBook('31')?.text).toBe('text 31');
    await loadBook('32');
    await loadBook('33');
    await loadBook('31'); // used again: now the freshest
    await loadBook('34');
    expect(loadedBook('32')).toBeUndefined();
    expect(loadedBook('31')).toBeDefined();
  });

  it('warms only books stored on this device', async () => {
    await cacheBook('41', 'text', '');
    const load = vi.fn(async () => {});
    await warmBook('41', load);
    await warmBook('42', load);
    expect(load.mock.calls).toEqual([['41']]);
  });

  it('does not hold PDFs', async () => {
    await cacheBook('51', '', '', new ArrayBuffer(8));
    await loadBook('51');
    expect(loadedBook('51')).toBeUndefined();
  });
});
