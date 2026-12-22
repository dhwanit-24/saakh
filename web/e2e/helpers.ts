import { expect, type Browser, type Page, type TestInfo } from '@playwright/test';

export const LOGINS = {
  ownerA: { email: process.env.TEST_OWNER_A_EMAIL, password: process.env.TEST_OWNER_A_PASSWORD },
  ownerB: { email: process.env.TEST_OWNER_B_EMAIL, password: process.env.TEST_OWNER_B_PASSWORD },
  admin: { email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD },
};
export type Who = keyof typeof LOGINS;
export const statePath = (who: Who) => `e2e/.auth/${who}.json`;

// A page signed in as one test login, at the size of the running project (phone or PC).
export async function as(browser: Browser, who: Who, info: TestInfo): Promise<Page> {
  const ctx = await browser.newContext({ ...info.project.use, storageState: statePath(who) });
  return ctx.newPage();
}

export const isPhone = (info: TestInfo) => info.project.name === 'phone';

// A fresh 10-digit mobile per run, so the stories can run again without clashing.
export const freshPhone = () => `98${String(Date.now()).slice(-8)}`;

// A name that is new each run (letters only, as names must be): "Vikas Bfc".
export const freshName = (first: string, phone: string) =>
  `${first} ${phone.slice(-3).split('').map(d => 'abcdefghij'[+d]).join('').replace(/^./, c => c.toUpperCase())}`;

export async function shot(page: Page, info: TestInfo, name: string) {
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `e2e/shots/${info.project.name}-${name}.png`, fullPage: true });
}

export async function search(page: Page, q: string) {
  await page.goto(`/check?q=${encodeURIComponent(q)}`);
  await expect(page.getByText(/found|No locks for/).first()).toBeVisible();
}

// Picks a "Paid until" date in the open dialog with Saakh's own calendar (no typing).
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export async function pickDate(page: Page, iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Paid until/ }).click();
  // Year first, then month, then day
  await dialog.getByRole('button', { name: String(y), exact: true }).click();
  await dialog.getByRole('button', { name: `${MONTHS[m - 1]} ${y}`, exact: true }).click();
  await dialog.getByRole('button', { name: `${d} ${MONTHS[m - 1]} ${y}`, exact: true }).click();
  await expect(dialog.getByRole('button', { name: new RegExp(`^Paid until ${d} ${MONTHS[m - 1].slice(0, 3)} ${y}$`) })).toBeVisible();
}
