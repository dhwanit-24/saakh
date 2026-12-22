import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { as, freshPhone } from './helpers';

// Screenshots of the screens changed by the 2026-12-22 security fixes, at a 390 px phone, for the owner's review.
// Into design/review/security/ (git-ignored). It adds one staff member to Test Lathi A and removes them again.
// Runs only when asked: $env:TOUR=1; npx.cmd playwright test e2e/tour-security.e2e.ts --project=phone
const dir = '../design/review/security';
test.use({ actionTimeout: 10_000, navigationTimeout: 20_000 });

async function snap(p: Page, name: string) {
  await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  await p.waitForTimeout(450); // popups finish opening
  await p.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test('security fixes tour', async ({ browser }, info: TestInfo) => {
  test.skip(!process.env.TOUR || info.project.name !== 'phone', 'review screenshots only: set TOUR=1, phone project');
  test.setTimeout(240_000);

  // Owner: the Lathi tab, "Sign out other devices", and Sign out with Saakh open in two tabs
  const owner = await as(browser, 'ownerA', info);
  await owner.goto('/lathi');
  await snap(owner, '01-lathi-tab');
  await owner.getByRole('button', { name: 'Sign out other devices' }).click();
  await snap(owner, '02-sign-out-other-devices');
  await owner.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  const twin = await owner.context().newPage();
  await twin.goto('/lathi');
  await twin.getByRole('button', { name: 'Sign out', exact: true }).click();
  await snap(twin, '03-sign-out-two-tabs');
  await twin.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await twin.close();

  // A staff phone asks to sign in: the number on the phone, on the owner's Home and in the Approve popup
  const phone = freshPhone();
  await owner.goto('/lathi/add-staff');
  await owner.getByRole('button', { name: /They don't have Google/ }).click();
  await owner.getByLabel('Staff name').fill('Tour Staff');
  await owner.getByLabel('Their mobile number').fill(phone);
  await owner.getByRole('button', { name: 'Make PIN' }).click();
  const pin = (await owner.locator('.figure-code').innerText()).replace(/\D/g, '');
  await owner.getByRole('button', { name: 'Done' }).click();
  const staff = await (await browser.newContext({ ...info.project.use })).newPage();
  await staff.goto('/staff');
  await staff.getByLabel('Your mobile number').fill(phone);
  await staff.getByLabel('Digit 1').click();
  await staff.keyboard.type(pin);
  await staff.getByRole('button', { name: 'Sign in' }).click();
  await expect(staff.getByText('Mobile and PIN are right')).toBeVisible();
  await snap(staff, '04-staff-waiting-number');
  await owner.goto('/home');
  await expect(owner.locator('.notice', { hasText: 'Tour Staff wants to sign in' })).toBeVisible({ timeout: 20_000 });
  await snap(owner, '05-home-request-number');
  await owner.goto('/lathi');
  await owner.locator('.row', { hasText: 'Tour Staff' }).click();
  await snap(owner, '06-approve-popup-number');
  await owner.getByRole('dialog').getByRole('button', { name: 'Not them' }).click();
  await owner.locator('.row', { hasText: 'Tour Staff' }).click();
  await owner.getByRole('dialog').getByRole('button', { name: 'Remove Tour' }).click();
  await owner.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(owner.locator('.row', { hasText: 'Tour Staff' })).toHaveCount(0);

  // Admin: Users with "Sign out", its popup, the limits in Settings, and Problems
  const admin = await as(browser, 'admin', info);
  await admin.goto('/admin/users');
  await snap(admin, '07-admin-users');
  await admin.getByRole('button', { name: /^Sign out .+ everywhere$/ }).first().click();
  await snap(admin, '08-admin-sign-out-everywhere');
  await admin.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await admin.goto('/admin/settings');
  await snap(admin, '09-admin-settings-limits');
  await admin.goto('/admin/problems');
  await snap(admin, '10-admin-problems');
  await admin.getByRole('button', { name: 'Open the admin menu' }).click();
  await snap(admin, '11-admin-menu');
});
