import { expect, type Locator, type Page } from '@playwright/test';

/** The whole app, screen by screen. */
export class Pos {
  readonly sync: Locator;
  readonly orderBar: Locator;
  readonly orderLines: Locator;
  readonly total: Locator;
  readonly payButton: Locator;
  readonly sheet: Locator;
  readonly cashInput: Locator;
  readonly payError: Locator;

  constructor(readonly page: Page) {
    this.sync = page.getByTestId('sync-status');
    this.orderBar = page.locator('.order-bar');
    this.orderLines = page.getByTestId('order-line');
    this.total = page.getByTestId('total');
    this.payButton = page.getByRole('button', { name: 'Bayaran · Pay' });
    this.sheet = page.getByRole('dialog');
    this.cashInput = this.sheet.getByLabel('Cash received');
    this.payError = this.sheet.getByRole('alert');
  }

  async open() {
    await this.page.goto('/');
    await expect(this.page.getByRole('list', { name: 'Products' })).toBeVisible();
  }

  product(name: string): Locator {
    return this.page.getByTestId('product').filter({ has: this.page.getByRole('heading', { name, exact: true }) });
  }

  async add(name: string, times = 1) {
    for (let i = 0; i < times; i++) await this.page.getByRole('button', { name: `Add 1 ${name}`, exact: true }).click();
  }

  async addPack(name: string, label: string, times = 1) {
    for (let i = 0; i < times; i++) await this.packButton(name, label).click();
  }

  packButton(name: string, label: string): Locator {
    return this.page.getByRole('button', { name: new RegExp(`^\\+ ${label} · ₱[\\d,.]+, ${name}$`) });
  }

  /** On phones the order is a bottom sheet: open it first. */
  async showOrder() {
    if ((await this.orderBar.isVisible()) && (await this.orderBar.getAttribute('aria-expanded')) === 'false') await this.orderBar.click();
  }

  async startPayment() {
    await this.showOrder();
    await this.payButton.click();
    await expect(this.sheet).toBeVisible();
  }

  async payCash(amount: string) {
    await this.startPayment();
    await this.cashInput.fill(amount);
    await this.sheet.getByRole('button', { name: 'Complete sale' }).click();
    await expect(this.page.getByTestId('sale-done')).toBeVisible();
  }

  async putOnListahan(customer: string) {
    await this.startPayment();
    await this.sheet.getByRole('radio', { name: /Ilista/ }).check();
    await this.sheet.getByRole('radio', { name: new RegExp(customer) }).check();
    await this.sheet.getByRole('button', { name: /listahan/ }).click();
  }

  async nextCustomer() {
    await this.sheet.getByRole('button', { name: 'Next customer' }).click();
    await expect(this.sheet).toBeHidden();
  }

  /** One quick cash sale of a single item, paid exactly. */
  async quickSale(name = 'Yelo') {
    await this.add(name);
    await this.startPayment();
    await this.sheet.getByRole('button', { name: /^Exact/ }).click();
    await this.sheet.getByRole('button', { name: 'Complete sale' }).click();
    await expect(this.page.getByTestId('sale-done')).toBeVisible();
    await this.nextCustomer();
  }

  async expectAllSent() {
    await expect(this.sync).toHaveAttribute('data-pending', '0', { timeout: 30_000 });
    await expect(this.sync).toContainText('All sent');
  }

  /** Opens Head office and waits until the server's figures match this phone's. */
  async expectHeadOfficeMatches(sales: number) {
    await this.page.goto('/#/head-office');
    const verdict = this.page.getByTestId('verdict');
    await expect(async () => {
      await this.page.getByRole('button', { name: /Check again|Checking/ }).click();
      await expect(verdict).toContainText('Everything matches', { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(this.page.getByTestId('server-sales')).toHaveText(String(sales));
    await expect(this.page.getByTestId('device-sales')).toHaveText(String(sales));
  }
}
