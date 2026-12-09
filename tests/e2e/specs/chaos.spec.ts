/**
 * Network chaos: the internet drops, replies get lost, the server fails, the network crawls,
 * the app is reloaded offline, two tabs sell at once, the app is closed mid-send.
 * After every one, head office must hold exactly what the phone recorded:
 * nothing lost, nothing counted twice.
 */
import type { Page, Route } from '@playwright/test';
import { expect, serverSummary, test } from '../fixtures';
import { Pos } from '../pages/Pos';

/** Counts POSTs to the sync endpoint and lets each test decide what happens to them. */
async function interceptSync(page: Page, decide: (n: number, route: Route) => Promise<void>) {
  const seen = { posts: 0 };
  await page.route('**/api/sync', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    seen.posts += 1;
    return decide(seen.posts, route);
  });
  return seen;
}

/** Tiny seeded random generator, so "random" chaos is the same on every run. */
function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

test.describe('Network chaos', () => {
  // Request-level faults need page.route, which can't see requests a service worker makes.
  test.use({ serviceWorkers: 'block' });

  test('selling offline: everything waits on the phone, then arrives once @smoke', async ({ pos, page, context, request }) => {
    await pos.open();
    await context.setOffline(true);
    await expect(pos.sync).toHaveAttribute('data-state', 'offline');

    await pos.quickSale('Yelo');
    await pos.add('Sardinas', 2);
    await pos.putOnListahan('Aling Rosa');
    await expect(page.getByTestId('saved-note')).toHaveText('Saved on this phone. It will be sent when you’re back online.');
    await pos.nextCustomer();
    await expect(pos.sync).toContainText('Offline · 2 records waiting to send');

    await page.getByRole('link', { name: /Ulat/ }).click();
    await expect(page.getByTestId('sale-row')).toHaveCount(2);
    await expect(page.locator('[data-testid="sale-row"][data-synced="false"]')).toHaveCount(2);
    await expect(page.getByTestId('sale-row').first()).toContainText('Not sent yet');

    await context.setOffline(false);
    await pos.expectAllSent();
    await expect(page.locator('[data-testid="sale-row"][data-synced="true"]')).toHaveCount(2);
    expect(await serverSummary(page, request)).toMatchObject({ sales: 2, salesTotal: 5300, utangOutstanding: 4800 });
    await pos.expectHeadOfficeMatches(2);
  });

  test('a reply lost on the way back is retried, and the server keeps one copy', async ({ pos, page, request }) => {
    const seen = await interceptSync(page, async (n, route) => {
      if (n <= 2) {
        await route.fetch(); // the server stores the sale…
        return route.abort('connectionreset'); // …but the phone never hears back
      }
      return route.continue();
    });
    await pos.open();
    await pos.quickSale('Kendi');
    await pos.expectAllSent();
    expect(seen.posts).toBe(3);
    expect(await serverSummary(page, request)).toMatchObject({ events: 1, sales: 1, salesTotal: 100 });
  });

  test('server errors: the status says so, offers a retry, and it gets through', async ({ pos, page, request }) => {
    let failing = true;
    await interceptSync(page, async (_n, route) => (failing ? route.fulfill({ status: 500, body: '{}' }) : route.continue()));
    await pos.open();
    await pos.quickSale('Toyo');
    await expect(pos.sync).toContainText('Server answered 500');
    await expect(pos.sync).toContainText('1 record waiting');
    await expect(pos.sync).toHaveAttribute('data-state', 'retrying');
    await expect(page.getByRole('button', { name: 'Retry now' })).toBeVisible();

    failing = false;
    await pos.expectAllSent();
    expect((await serverSummary(page, request)).sales).toBe(1);
  });

  test('a slow network never slows the counter down', async ({ pos, page, request }) => {
    await interceptSync(page, async (_n, route) => {
      await new Promise((r) => setTimeout(r, 2500));
      await route.continue().catch(() => {}); // the page may have moved on
    });
    await pos.open();
    const started = Date.now();
    for (const item of ['Yelo', 'Kendi', 'Toyo']) await pos.quickSale(item);
    expect(Date.now() - started).toBeLessThan(8_000); // three sales while the first request is still crawling
    await expect(pos.sync).toHaveAttribute('data-state', 'syncing');
    await pos.expectAllSent();
    expect(await serverSummary(page, request)).toMatchObject({ sales: 3, salesTotal: 1600 });
  });

  test('closing the app mid-send loses nothing', async ({ pos, page, context, request }) => {
    const seen = await interceptSync(page, () => new Promise<void>(() => {})); // the request never finishes
    await pos.open();
    await pos.quickSale('Sabong panlaba');
    await expect.poll(() => seen.posts).toBe(1);
    await page.close();

    const again = new Pos(await context.newPage());
    await again.open();
    await again.expectAllSent();
    expect(await serverSummary(again.page, request)).toMatchObject({ sales: 1, salesTotal: 2200 });
  });

  test('two tabs selling offline at once: both sales, each sent once', async ({ pos, page, context, request }) => {
    await pos.open();
    const other = new Pos(await context.newPage());
    await other.open();
    await context.setOffline(true);

    await pos.quickSale('Yelo');
    await other.quickSale('Kendi');
    await other.page.getByRole('link', { name: /Ulat/ }).click();
    await expect(other.page.getByTestId('sale-row')).toHaveCount(2); // the other tab's sale shows up too

    await context.setOffline(false);
    await pos.expectAllSent();
    await other.expectAllSent();
    expect(await serverSummary(page, request)).toMatchObject({ events: 2, sales: 2, salesTotal: 600 });
  });

  test('a flaky network (lost requests, lost replies, 503s) still ends exactly right', async ({ pos, page, request }) => {
    test.setTimeout(90_000);
    const random = seeded(20261209);
    let faults = 0;
    await interceptSync(page, async (_n, route) => {
      const roll = random();
      if (faults < 8 && roll < 0.6) {
        faults += 1;
        if (roll < 0.2) return route.abort('connectionreset');
        if (roll < 0.4) return route.fulfill({ status: 503, body: '{}' });
        await route.fetch(); // stored, reply lost
        return route.abort('connectionreset');
      }
      return route.continue();
    });
    await pos.open();
    const items = ['Yelo', 'Kendi', 'Toyo', 'Yelo', 'Shampoo', 'Kendi'];
    for (const item of items) await pos.quickSale(item);
    await pos.expectAllSent();
    expect(faults).toBeGreaterThan(0);
    expect(await serverSummary(page, request)).toMatchObject({ events: 6, sales: 6, salesTotal: 3000 });
    await pos.expectHeadOfficeMatches(6);
  });
});

test.describe('Offline app', () => {
  test('the app opens and sells with no internet at all, after one online visit', async ({ pos, page, context, browserName, request }) => {
    test.skip(browserName !== 'chromium', 'Service-worker offline reloads are checked in Chromium');
    await pos.open();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload(); // now the service worker controls the page
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

    await context.setOffline(true);
    await pos.quickSale('Kendi');
    await page.reload(); // offline: served from the service worker's cache
    await expect(page.getByRole('list', { name: 'Products' })).toBeVisible();
    await expect(pos.sync).toContainText('Offline · 1 record waiting to send');
    await expect(pos.product('Kendi').getByTestId('stock')).toHaveText('2 packs + 49 pcs left');

    await context.setOffline(false);
    await pos.expectAllSent();
    expect((await serverSummary(page, request)).sales).toBe(1);
  });
});
