import { expect, test, type Page } from '@playwright/test';
import { mockCatalog, register, uniqueNickname } from './helpers';

const many = Array.from({ length: 40 }, (_, i) => ({ id: String(9000 + i), title: `Catalog Book ${i}`, author: 'Author' }));

async function open(page: Page) {
  await mockCatalog(page);
  await page.route('**/api/catalog/books?**', (route) => route.fulfill({ json: { books: many } }));
  await register(page, uniqueNickname());
}

/** Everything that can scroll vertically, and whether the page itself can be dragged. */
const layout = (page: Page) =>
  page.evaluate(() => {
    window.scrollTo(0, 500);
    document.documentElement.scrollTop = 500;
    document.body.scrollTop = 500;
    const root = document.getElementById('root')!;
    root.scrollTop = 500;
    const scrollers = Array.from(document.querySelectorAll<HTMLElement>('body *')).filter(
      (el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.clientHeight > 0,
    );
    return { moved: window.scrollY + document.documentElement.scrollTop + document.body.scrollTop + root.scrollTop, scrollers: scrollers.length };
  });

const scroller = (page: Page) => page.locator('.overscroll-contain').first();
const titleTop = (page: Page) => page.locator('h1').first().evaluate((el) => Math.round(el.getBoundingClientRect().top));

test('only the content scrolls: the page itself never moves and its header stays put', async ({ page }) => {
  await open(page);
  for (const path of ['/', '/search?q=catalog', '/my-books']) {
    await page.goto(path);
    await expect(page.locator('h1').first()).toBeVisible();
    if (path !== '/my-books') await expect(page.getByRole('link', { name: /Catalog Book 3,/ }).first()).toBeVisible();
    const top = await titleTop(page);
    await scroller(page).evaluate((el) => el.scrollTo(0, 600));
    expect(await layout(page), path).toEqual({ moved: 0, scrollers: 1 });
    expect(await titleTop(page), path).toBe(top);
  }
});

test('the content ends above the tab bar and reaches the bottom of the screen', async ({ page }) => {
  await open(page);
  await page.goto('/search?q=catalog');
  await expect(page.getByRole('link', { name: /Catalog Book 3,/ }).first()).toBeVisible();
  const { bottom, lastBottom, height } = await scroller(page).evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    const cards = el.querySelectorAll('a');
    return { bottom: el.getBoundingClientRect().bottom, lastBottom: cards[cards.length - 1]!.getBoundingClientRect().bottom, height: innerHeight };
  });
  expect(bottom).toBe(height);
  const nav = page.getByRole('navigation', { name: 'Mobile Navigation' });
  const limit = (await nav.isVisible()) ? (await nav.boundingBox())!.y : height;
  expect(lastBottom).toBeLessThanOrEqual(limit);
});

test('"back" from a book returns to the same search and the same place', async ({ page }) => {
  await open(page);
  await page.goto('/search');
  await page.getByRole('searchbox').or(page.getByRole('textbox')).first().fill('catalog');
  await expect(page.getByRole('link', { name: /Catalog Book 3,/ }).first()).toBeVisible();
  await expect(page).toHaveURL(/q=catalog/);
  await scroller(page).evaluate((el) => el.scrollTo(0, 700));
  await page.waitForTimeout(100);
  await page.getByRole('link', { name: /Catalog Book 2\d,/ }).first().evaluate((el: HTMLElement) => el.click());
  await expect(page.getByText('First paragraph of the sample book.')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('link', { name: /Catalog Book 3,/ }).first()).toBeAttached();
  await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop)).toBe(700);
});

test('another search starts from the top', async ({ page }) => {
  await open(page);
  await page.goto('/search?q=catalog');
  await expect(page.getByRole('link', { name: /Catalog Book 3,/ }).first()).toBeVisible();
  await scroller(page).evaluate((el) => el.scrollTo(0, 700));
  await page.getByRole('searchbox').or(page.getByRole('textbox')).first().fill('catalog two');
  await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop)).toBe(0);
});

test('dragging the results puts the keyboard away', async ({ page }) => {
  await open(page);
  await page.goto('/search?q=catalog');
  const input = page.getByRole('searchbox').or(page.getByRole('textbox')).first();
  await input.focus();
  await scroller(page).dispatchEvent('touchmove');
  await expect(input).not.toBeFocused();
});

test('a tab comes back as it was left, and tapping it again scrolls to the top', async ({ page }) => {
  await open(page);
  await page.goto('/search');
  await page.getByRole('searchbox').or(page.getByRole('textbox')).first().fill('catalog');
  await expect(page.getByRole('link', { name: /Catalog Book 3,/ }).first()).toBeVisible();
  await expect(page).toHaveURL(/q=catalog/);
  await scroller(page).evaluate((el) => el.scrollTo(0, 700));
  await page.waitForTimeout(100);

  const tab = (name: string) => page.getByRole('link', { name, exact: true }).locator('visible=true');
  await tab('My Books').click();
  await expect(page).toHaveURL(/my-books/);
  await tab('Search').click();
  await expect(page).toHaveURL(/q=catalog/);
  await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop)).toBe(700);
  await tab('Search').click();
  await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop)).toBe(0);
  await expect(page).toHaveURL(/q=catalog/);
});
