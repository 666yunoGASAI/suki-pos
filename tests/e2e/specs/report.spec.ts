/** The end-of-day ulat. */
import { expect, test } from '../fixtures';

test.describe('Ulat (daily report)', () => {
  test('adds up cash, listahan and payments, and expected cash in the drawer @smoke', async ({ pos, page }) => {
    await pos.open();
    await pos.addPack('Kape 3-in-1', 'strip of 10'); // 95 cash
    await pos.payCash('100');
    await pos.nextCustomer();
    await pos.add('Sardinas', 2); // 48 utang
    await pos.putOnListahan('Aling Rosa');
    await pos.nextCustomer();
    await page.goto('/#/listahan/rosa');
    await page.getByLabel('Amount paid').fill('30');
    await page.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByTestId('customer-balance')).toHaveText('₱18.00');

    await page.goto('/#/ulat');
    await expect(page.getByTestId('gross')).toHaveText('₱143.00');
    await expect(page.getByTestId('cash-sales')).toHaveText('₱95.00');
    await expect(page.getByTestId('utang-sales')).toHaveText('₱48.00');
    await expect(page.getByTestId('collections')).toHaveText('₱30.00');
    await expect(page.getByTestId('expected-cash')).toHaveText('₱125.00');
    await expect(page.getByTestId('best-sellers').getByRole('listitem').first()).toContainText('Kape 3-in-1');
    await expect(page.getByTestId('sale-row')).toHaveCount(2);
  });

  test('"today" is the Philippine day, even for a phone set to another time zone', async ({ browser }) => {
    const context = await browser.newContext({ timezoneId: 'America/Los_Angeles' });
    const page = await context.newPage();
    // 9 AM Wednesday in Manila is still Tuesday afternoon in Los Angeles.
    await page.clock.setFixedTime(new Date('2026-12-09T09:00:00+08:00'));
    await page.goto('/#/ulat');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ulat ngayong araw');
    await expect(page.getByText('Wednesday, December 9')).toBeVisible();
    await context.close();
  });
});
