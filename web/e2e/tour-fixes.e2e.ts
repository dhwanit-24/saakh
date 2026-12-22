import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { as, freshPhone, isPhone } from './helpers';

// Screenshots of the 2026-12-21 fixes for the owner's review, into design/review/fixes/.
// It adds one test staff member to Test Lathi A and removes them again; nothing else is saved.
// Runs only when asked: $env:TOUR=1; npx.cmd playwright test e2e/tour-fixes.e2e.ts
const snap = async (p: Page, info: TestInfo, name: string, full = false) => {
  await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); // the Cloudflare check never goes quiet
  await p.waitForTimeout(400);
  await p.screenshot({ path: `../design/review/fixes/${info.project.name}-${name}.png`, fullPage: full });
};

test('fixes tour', async ({ browser }, info) => {
  test.skip(!process.env.TOUR, 'review screenshots only: set TOUR=1');
  test.setTimeout(180_000);

  // Staff sign-in: only the room it needs
  const v = await (await browser.newContext({ ...info.project.use })).newPage();
  await v.goto('/staff');
  await snap(v, info, '01-staff-sign-in');

  // Lock a new person: limits, formats and counters under the number fields
  const o = await as(browser, 'ownerA', info);
  await o.goto('/lock-new');
  await o.getByLabel('Mobile number').fill('98150');
  await o.getByLabel('Aadhaar, last 4 digits').fill('48');
  await o.getByLabel('GST number').fill('27abcpm');
  await o.getByLabel('Bank account number').fill('1234567');
  await snap(o, info, '02-lock-new-counters', true);

  // Sign out asks first
  await o.goto('/lathi');
  await o.getByRole('button', { name: 'Sign out' }).click();
  await snap(o, info, '03-sign-out-check');
  await o.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // A staff phone waiting for approval: the strip on Home, and the staff member's buttons
  const phone = freshPhone();
  await o.goto('/lathi/add-staff');
  await o.getByRole('button', { name: /They don't have Google/ }).click();
  await o.getByLabel('Staff name').fill('Tour Staff');
  await o.getByLabel('Their mobile number').fill(phone);
  await o.getByRole('button', { name: 'Make PIN' }).click();
  const pin = (await o.locator('.figure-code').innerText()).replace(/\D/g, '');
  await o.getByRole('button', { name: 'Done' }).click();
  await v.goto('/staff');
  await v.getByLabel('Your mobile number').fill(phone);
  await v.getByLabel('Digit 1').click();
  await v.keyboard.type(pin);
  await v.getByRole('button', { name: 'Sign in' }).click();
  await expect(v.getByText('Mobile and PIN are right')).toBeVisible();
  await snap(v, info, '04-staff-waiting');
  await o.goto('/home');
  await expect(o.getByText('Tour Staff wants to sign in')).toBeVisible();
  await snap(o, info, '05-home-approve-strip');
  await o.goto('/lathi');
  await o.locator('.row', { hasText: 'Tour Staff' }).click();
  await snap(o, info, '06-staff-buttons');
  await o.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await o.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(o.getByText('Tour Staff removed')).toBeVisible();

  // Admin: "+1 year" and Saakh's own calendar, then the Suspend reasons (both cancelled)
  const a = await as(browser, 'admin', info);
  await a.goto('/admin/lathis');
  await a.getByLabel('Search lathis').fill('Test Lathi A');
  if (isPhone(info)) await a.locator('.row', { hasText: 'Test Lathi A' }).click();
  await a.getByRole('button', { name: /^(Extend|Restore)$/ }).first().click();
  await a.getByRole('dialog').getByRole('button', { name: '+1 year' }).click();
  await snap(a, info, '07a-admin-plus-one-year');
  await a.getByRole('dialog').getByRole('button', { name: /^Paid until/ }).click();
  await snap(a, info, '07b-admin-calendar-year');
  const y = new Date().getFullYear() + 2;
  await a.getByRole('dialog').getByRole('button', { name: String(y), exact: true }).click();
  await snap(a, info, '07c-admin-calendar-month');
  await a.getByRole('dialog').getByRole('button', { name: `March ${y}`, exact: true }).click();
  await snap(a, info, '07d-admin-calendar-day');
  await a.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await a.goto('/admin/lathis');
  await a.getByLabel('Search lathis').fill('Test Lathi A');
  if (isPhone(info)) await a.locator('.row', { hasText: 'Test Lathi A' }).click();
  await a.getByRole('button', { name: 'Suspend' }).first().click();
  await snap(a, info, '08-admin-suspend');
  await a.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
});
