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
