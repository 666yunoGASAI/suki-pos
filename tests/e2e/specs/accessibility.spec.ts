import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';

const scan = (page: Page) => new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();

test.describe('Accessibility', () => {
  test('every screen has no WCAG A/AA violations', async ({ pos, page }) => {
    await pos.open();
    expect((await scan(page)).violations).toEqual([]);
    for (const path of ['/#/listahan', '/#/listahan/rosa', '/#/ulat', '/#/head-office']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect((await scan(page)).violations, path).toEqual([]);
    }
  });

  test('the payment sheet, its errors and the offline status have no violations', async ({ pos, page, context }) => {
    await pos.open();
    await context.setOffline(true);
    await pos.add('Sardinas');
    await pos.startPayment();
    await pos.sheet.getByRole('button', { name: 'Complete sale' }).click();
    await expect(pos.payError).toBeVisible();
    expect((await scan(page)).violations).toEqual([]);
    await pos.sheet.getByRole('radio', { name: /Ilista/ }).check();
    expect((await scan(page)).violations).toEqual([]);
  });

  test('a keyboard-only cashier can sell, and focus comes back after paying', async ({ pos, page }) => {
    await pos.open();
    await pos.showOrder();
    await page.getByRole('button', { name: 'Add 1 Yelo' }).focus();
    await page.keyboard.press('Enter');
    await pos.payButton.focus();
    await page.keyboard.press('Enter');
    await expect(pos.cashInput).toBeFocused();
    await page.keyboard.type('5');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Sale saved' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(pos.sheet).toBeHidden();
    // The Pay button is disabled now (empty order), so focus goes back to the shelf.
    await expect(page.getByRole('button', { name: 'Add 1 Kape 3-in-1' })).toBeFocused();
  });
});
