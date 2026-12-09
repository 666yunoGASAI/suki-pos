/**
 * Shared fixtures. Every test gets a fresh browser context, so a fresh device:
 * its own IndexedDB, and its own store id on the demo server.
 */
import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
import { Pos } from './pages/Pos';

/** What the server holds for the store this page belongs to. */
export async function serverSummary(page: Page, request: APIRequestContext) {
  const storeId = await page.evaluate(() => localStorage.getItem('suki-pos:store-id'));
  const res = await request.get(`/api/sync?storeId=${storeId}`);
  expect(res.ok()).toBe(true);
  return (await res.json()) as { events: number; sales: number; salesTotal: number; payments: number; paymentsTotal: number; utangOutstanding: number };
}

export const test = base.extend<{ pos: Pos }>({
  pos: async ({ page }, use) => use(new Pos(page)),
});

export { expect };
