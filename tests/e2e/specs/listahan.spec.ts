/** Utang on the listahan: limits, payments, new suki. */
import { expect, test } from '../fixtures';

test.describe('Listahan', () => {
  test('a sale on the listahan raises what the suki owes @smoke', async ({ pos, page }) => {
    await pos.open();
    await pos.add('Sardinas', 2);
    await pos.putOnListahan('Aling Rosa');
    await expect(page.getByTestId('now-owes')).toHaveText('now owes ₱48.00');
    await pos.nextCustomer();

    await page.goto('/#/listahan');
    await expect(page.getByTestId('total-owed')).toHaveText('₱48.00');
    await page.getByRole('link', { name: /Aling Rosa/ }).click();
    await expect(page.getByTestId('customer-balance')).toHaveText('₱48.00');
    await expect(page.getByTestId('ledger-entry')).toHaveCount(1);
    await expect(page.getByTestId('ledger-entry')).toContainText('Utang · 2 items');
  });

  test('a sale that would pass the credit limit is refused', async ({ pos }) => {
    await pos.open();
    await pos.addPack('Itlog', 'tray of 30', 2); // ₱510, Mang Ben's limit is ₱300
    await pos.putOnListahan('Mang Ben');
    await expect(pos.payError).toHaveText('Mang Ben would owe ₱510.00, over the ₱300.00 limit. Ask for a payment first, or take cash.');
    await expect(pos.page.getByTestId('sale-done')).toHaveCount(0);
  });

  test('payments: partial, too much, then paid in full', async ({ pos, page }) => {
    await pos.open();
    await pos.add('Sabong panlaba', 3); // ₱66
    await pos.putOnListahan('Kuya Jun');
    await pos.nextCustomer();
    await page.goto('/#/listahan/jun');
    const amount = page.getByLabel('Amount paid');

    await amount.fill('20');
    await page.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Recorded' })).toHaveText('Recorded ₱20.00 from Kuya Jun.');
    await expect(page.getByTestId('customer-balance')).toHaveText('₱46.00');

    await amount.fill('50');
    await page.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByRole('alert')).toHaveText('Kuya Jun only owes ₱46.00.');

    await page.getByRole('button', { name: /Paid in full/ }).click();
    await page.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByTestId('customer-balance')).toHaveText('₱0.00');
    await expect(page.getByRole('button', { name: 'Record payment' })).toBeDisabled();
    await expect(page.getByTestId('ledger-entry')).toHaveCount(3);
  });

  test('the notebook keeps the order things happened, even within the same second', async ({ pos, page }) => {
    await page.clock.setFixedTime(new Date('2026-12-09T16:20:00+08:00')); // every record gets the same timestamp
    await pos.open();
    await pos.add('Sardinas', 2);
    await pos.putOnListahan('Aling Rosa');
    await pos.nextCustomer();
    await page.goto('/#/listahan/rosa');
    for (const amount of ['30', '10']) {
      await page.getByLabel('Amount paid').fill(amount);
      await page.getByRole('button', { name: 'Record payment' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Recorded' })).toContainText(`₱${amount}.00`);
    }
    const rows = page.getByTestId('ledger-entry');
    await expect(rows.nth(0)).toContainText('Utang');
    await expect(rows.nth(0)).toContainText('₱48.00');
    await expect(rows.nth(1)).toContainText('₱18.00'); // running balance after paying 30
    await expect(rows.nth(2)).toContainText('₱8.00');
    await page.reload(); // same order after replaying from storage
    await expect(page.getByTestId('ledger-entry').nth(0)).toContainText('Utang');
    await expect(page.getByTestId('ledger-entry').nth(2)).toContainText('₱8.00');
  });

  test('adding a suki: new names only', async ({ page }) => {
    await page.goto('/#/listahan');
    await page.getByLabel('Name').fill('aling rosa');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('aling rosa is already on the listahan.');

    await page.getByLabel('Name').fill('  Mang   Lito ');
    await page.getByLabel('Credit limit').selectOption({ label: '₱1,000.00' });
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByTestId('suki')).toHaveCount(4);
    await expect(page.getByTestId('suki').filter({ hasText: 'Mang Lito' })).toContainText('bayad na');
  });
});
