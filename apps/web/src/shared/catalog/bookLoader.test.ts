import { describe, expect, it, vi } from 'vitest';
import { cacheBook } from './bookCache';
import { preloadBooks } from './bookLoader';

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
