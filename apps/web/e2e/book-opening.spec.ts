import { expect, test } from '@playwright/test';
import { mockCatalog, pinEnglish, register, uniqueNickname } from './helpers';

test('a catalog book opens, and opens again from the device without the network', async ({ page }) => {
  await mockCatalog(page);
  let downloads = 0;
  page.on('request', (r) => {
    if (r.url().includes('/api/catalog/book/')) downloads += 1;
  });
  await register(page, uniqueNickname());
  await page.goto('/reader/777');
  await expect(page.getByText('First paragraph of the sample book.')).toBeVisible();
  await page.goto('/reader/777');
  await expect(page.getByText('First paragraph of the sample book.')).toBeVisible();
  expect(downloads).toBe(1);
});

test('a signed-in reader does not wait for the session check', async ({ page }) => {
  await mockCatalog(page);
  await register(page, uniqueNickname());
  await page.goto('/reader/778');
  await expect(page.getByText('First paragraph of the sample book.')).toBeVisible();

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/auth/me', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/reader/778');
  await expect(page.getByText('First paragraph of the sample book.')).toBeVisible();
  release();
});

test('an expired session still leads to the sign-in page', async ({ page, context }) => {
  await pinEnglish(page);
  await register(page, uniqueNickname());
  await context.clearCookies();
  await page.goto('/my-books');
  await page.waitForURL(/\/auth/);
});

test('a recent book missing on this device is fetched in the background', async ({ page }) => {
  await mockCatalog(page);
  await register(page, uniqueNickname());
  await page.goto('/reader/779');
  await expect(page.getByText('First paragraph of the sample book.')).toBeVisible();
  // Same account, empty book cache: as on a reinstalled app.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('flibusta-cache');
        open.onsuccess = () => {
          const tx = open.result.transaction('books', 'readwrite');
          tx.objectStore('books').clear();
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  const fetched = page.waitForRequest((r) => r.url().includes('/api/catalog/book/779/fb2'));
  await page.goto('/');
  await fetched;
});

test('search results follow the typing, and Flibusta is asked only when our catalog has nothing', async ({ page }) => {
  await mockCatalog(page);
  let live = 0;
  page.on('request', (r) => {
    if (r.url().includes('/api/catalog/search')) live += 1;
  });
  await page.route('**/api/catalog/books?**', (route) => {
    const q = new URL(route.request().url()).searchParams.get('q')!;
    const books = q.startsWith('known') ? [{ id: '801', title: `Result for ${q}`, author: 'A' }] : [];
    return route.fulfill({ json: { books } });
  });
  await register(page, uniqueNickname());
  await page.goto('/search');
  const input = page.getByRole('searchbox').or(page.getByRole('textbox')).first();
  await input.fill('known');
  await expect(page.getByRole('link', { name: /Result for known/ })).toBeVisible();
  await input.fill('known book');
  await expect(page.getByRole('link', { name: /Result for known book/ })).toBeVisible();
  expect(live).toBe(0);
  await input.fill('brand new');
  await expect(page.getByRole('link', { name: /Mocked Catalog Book/ })).toBeVisible();
  expect(live).toBe(1);
});

test('the top result is downloaded while the reader looks at it', async ({ page }) => {
  await mockCatalog(page);
  await register(page, uniqueNickname());
  await page.goto('/search');
  const fetched = page.waitForRequest((r) => r.url().includes('/api/catalog/book/777/fb2'));
  await page.getByRole('searchbox').or(page.getByRole('textbox')).first().fill('mock');
  await fetched;
});

test('switching tabs and opening a ready book show no loading state', async ({ page }) => {
  await mockCatalog(page);
  await register(page, uniqueNickname());
  await page.goto('/search?q=mock');
  const card = page.getByRole('link', { name: /Mocked Catalog Book/ }).first();
  await expect(card).toBeVisible();
  await page.waitForResponse((r) => r.url().includes('/api/catalog/book/777/fb2'));
  await page.waitForTimeout(1500); // the book is parsed, the other pages' code has arrived
  await page.evaluate(() => {
    const w = window as unknown as { loadingSeen: string[] };
    w.loadingSeen = [];
    new MutationObserver(() => {
      if (document.querySelector('.animate-spin')) w.loadingSeen.push('spinner');
      if (document.querySelector('[role="status"][aria-live]')?.textContent?.includes('Opening')) w.loadingSeen.push('opening');
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole('link', { name: 'My Books', exact: true }).locator('visible=true').click();
  await expect(page.getByRole('heading', { level: 1, name: 'My Books' })).toBeVisible();
  await page.getByRole('link', { name: 'Search', exact: true }).locator('visible=true').click();
  await card.click();
  await expect(page.getByText('First paragraph of the sample book.')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { loadingSeen: string[] }).loadingSeen)).toEqual([]);
});
