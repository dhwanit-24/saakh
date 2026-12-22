import { expect, test, type Browser, type TestInfo } from '@playwright/test';
import { LOGINS, as, statePath } from './helpers';

// A lost or stolen phone (security check, 2026-12-22): "Sign out other devices" on the Lathi tab, and the admin's
// "Sign out" on Users, end the other sign-ins at once (the database checks the sign-in still exists on every call).
// Uses fresh sign-ins as owner B, and saves a fresh one at the end for the tests that run after it.

async function signIn(browser: Browser, info: TestInfo) {
  const { email, password } = LOGINS.ownerB;
  const page = await (await browser.newContext({ ...info.project.use })).newPage();
  await page.goto('/sign-in');
  await page.getByLabel('Test email').fill(email!);
  await page.getByLabel('Test password').fill(password!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/sign-in/, { timeout: 40_000 });
  return page;
}

test('a lost phone can be signed out, by the owner or by the admin', async ({ browser }, info) => {
  test.skip(!LOGINS.ownerB.email || !LOGINS.ownerB.password || !LOGINS.admin.email, 'missing logins in .env.test.local');
  test.setTimeout(150_000);
  const lost = await signIn(browser, info);
  const kept = await signIn(browser, info);

  // On the phone they still have: Lathi tab → Sign out other devices; this phone stays signed in
  await kept.goto('/lathi');
  await kept.getByRole('button', { name: 'Sign out other devices' }).click();
  await kept.getByRole('dialog').getByRole('button', { name: 'Sign out other devices' }).click();
  await expect(kept.getByRole('dialog')).toContainText('Every other phone and computer with your account is signed out.');
  await kept.getByRole('dialog').getByRole('button', { name: 'Done' }).click();

  // The lost phone is out at its next step, not an hour later
  await lost.goto('/check');
  await expect(lost).toHaveURL(/\/sign-in$/, { timeout: 20_000 });
  await kept.goto('/lathi');
  await expect(kept.getByText('Test Lathi B').first()).toBeVisible();

  // The admin signs owner B out everywhere (Users → Sign out, with a reason for the activity log)
  const admin = await as(browser, 'admin', info);
  await admin.goto('/admin/users');
  await admin.getByRole('searchbox', { name: 'Search users' }).fill(LOGINS.ownerB.email!);
  await admin.getByRole('button', { name: /^Sign out .+ everywhere$/ }).click();
  await admin.getByRole('dialog').getByLabel('Reason').fill('Phone lost (test)');
  await admin.getByRole('dialog').getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(admin.getByText(/signed out everywhere$/)).toBeVisible();
  await kept.goto('/check');
  await expect(kept).toHaveURL(/\/sign-in$/, { timeout: 20_000 });

  // A fresh sign-in for the tests after this one
  const again = await signIn(browser, info);
  await again.waitForLoadState('networkidle');
  await again.context().storageState({ path: statePath('ownerB') });
  await Promise.all([lost, kept, admin, again].map(p => p.context().close()));
});
