/** At the counter: building an order, tingi, stock limits, cash and change. */
import { expect, serverSummary, test } from '../fixtures';

test.describe('Selling', () => {
  test('a cash sale shows the change and updates the shelf @smoke', async ({ pos }) => {
    await pos.open();
    await pos.add('Kape 3-in-1');
    await pos.addPack('Kape 3-in-1', 'strip of 10');
    await pos.add('Pancit canton', 2);
    await pos.showOrder();
    await expect(pos.orderLines).toHaveCount(3);
    await expect(pos.total).toHaveText('₱141.00');

    await pos.payCash('200');
    await expect(pos.page.getByTestId('change')).toHaveText('₱59.00');
    await pos.nextCustomer();
    await expect(pos.product('Kape 3-in-1').getByTestId('stock')).toHaveText('4 packs + 9 pcs left'); // 60 − 11
    await expect(pos.product('Pancit canton').getByTestId('stock')).toHaveText('34 left');
    await pos.showOrder();
    await expect(pos.orderLines).toHaveCount(0);
  });

  test('not enough cash is explained, and nothing is saved', async ({ pos }) => {
    await pos.open();
    await pos.add('Sardinas');
    await pos.startPayment();
    await pos.cashInput.fill('20');
    await pos.sheet.getByRole('button', { name: 'Complete sale' }).click();
    await expect(pos.payError).toHaveText('That’s ₱4.00 short.');
    await pos.cashInput.fill('abc');
    await pos.sheet.getByRole('button', { name: 'Complete sale' }).click();
    await expect(pos.payError).toHaveText('Enter how much cash the customer gave.');
    await pos.page.keyboard.press('Escape');
    await expect(pos.sheet).toBeHidden();
    await pos.showOrder();
    await expect(pos.orderLines).toHaveCount(1);
  });

  test('quick amounts fill the cash and preview the change', async ({ pos }) => {
    await pos.open();
    await pos.add('Softdrink 8 oz', 3); // ₱45
    await pos.startPayment();
    await expect(pos.sheet.getByRole('group', { name: 'Quick amounts' }).getByRole('button')).toHaveText(['Exact ₱45.00', '₱60.00', '₱50.00', '₱100.00']);
    await pos.sheet.getByRole('button', { name: '₱100.00' }).click();
    await expect(pos.sheet.getByText('Sukli (change): ₱55.00')).toBeVisible();
  });

  test('you can sell exactly what is on the shelf, and no more', async ({ pos }) => {
    await pos.open();
    await pos.addPack('Itlog', 'tray of 30', 2); // all 60 eggs
    await expect(pos.page.getByRole('button', { name: 'Add 1 Itlog', exact: true })).toBeDisabled();
    await expect(pos.packButton('Itlog', 'tray of 30')).toBeDisabled();
    await pos.payCash('510');
    await pos.nextCustomer();
    await expect(pos.product('Itlog').getByTestId('stock')).toHaveText('Out of stock');
  });

  test('a double tap on "Complete sale" records one sale, not two', async ({ pos, page, request }) => {
    await pos.open();
    await pos.add('Yelo');
    await pos.startPayment();
    await pos.cashInput.fill('5');
    await pos.sheet.getByRole('button', { name: 'Complete sale' }).dblclick();
    await expect(page.getByTestId('sale-done')).toBeVisible();
    await pos.nextCustomer();
    await pos.expectAllSent();
    expect((await serverSummary(page, request)).sales).toBe(1);
    await page.goto('/#/ulat');
    await expect(page.getByTestId('sale-row')).toHaveCount(1);
  });

  test('the order survives a reload', async ({ pos, page }) => {
    await pos.open();
    await pos.add('Kendi', 5);
    await page.reload();
    await pos.showOrder();
    await expect(pos.total).toHaveText('₱5.00');
  });
});
