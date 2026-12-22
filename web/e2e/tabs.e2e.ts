import { expect, test } from '@playwright/test';
import { LOGINS, statePath } from './helpers';

// Each tab keeps its own account (the owner's request, 2026-12-21): a pasted link opens as the same account;
// signing out there and signing in as someone else leaves the first tab exactly as it was.
test('two tabs, two accounts', async ({ browser }, info) => {
  const { email, password } = LOGINS.ownerB;
  test.skip(!email || !password, 'missing ownerB in .env.test.local');
  const ctx = await browser.newContext({ ...info.project.use, storageState: statePath('ownerA') });
  try {
    const first = await ctx.newPage();
    await first.goto('/lathi');
    await expect(first.getByText('Test Lathi A').first()).toBeVisible();

    // The same link pasted into a new tab: same account
    const second = await ctx.newPage();
    await second.goto(first.url());
    await expect(second.getByText('Test Lathi A').first()).toBeVisible();

    // Sign out in the second tab only (it asks first, and says the account is open in another tab too)
    await second.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(second.getByRole('dialog')).toContainText('Saakh is also open in another tab with your account.');
    await second.getByRole('dialog').getByRole('button', { name: 'Sign out of this tab only' }).click();
    await expect(second).toHaveURL(/\/sign-in$/);

    // A new tab (or the home-screen icon) now starts signed out: nobody else on this phone carries on as them
    const fresh = await ctx.newPage();
    await fresh.goto('/lathi');
    await expect(fresh).toHaveURL(/\/sign-in$/);
    await fresh.close();

    // Sign in there as another lathi's owner
    await second.getByLabel('Test email').fill(email!);
    await second.getByLabel('Test password').fill(password!);
    await second.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(second).not.toHaveURL(/sign-in/, { timeout: 40_000 });
    await second.goto('/lathi');
    await expect(second.getByText('Test Lathi B').first()).toBeVisible();

    // The same account signed in again on its own in a third tab (after "this tab only" there)
    const third = await ctx.newPage();
    await third.goto('/lathi');
    await expect(third.getByText('Test Lathi B').first()).toBeVisible();
    await third.getByRole('button', { name: 'Sign out', exact: true }).click();
    await third.getByRole('dialog').getByRole('button', { name: 'Sign out of this tab only' }).click();
    await expect(third).toHaveURL(/\/sign-in$/);
    await third.getByLabel('Test email').fill(email!);
    await third.getByLabel('Test password').fill(password!);
    await third.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(third).not.toHaveURL(/sign-in/, { timeout: 40_000 });

    // "Sign out of all tabs" ends the account in every tab: on this sign-in (a fourth tab continues it) and on the other
    const fourth = await ctx.newPage();
    await fourth.goto('/lathi');
    await expect(fourth.getByText('Test Lathi B').first()).toBeVisible();
    await fourth.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(fourth.getByRole('dialog')).toContainText('Saakh is also open in another tab with your account.');
    await fourth.getByRole('dialog').getByRole('button', { name: 'Sign out of all tabs' }).click();
    await expect(fourth).toHaveURL(/\/sign-in$/);
    await expect(third).toHaveURL(/\/sign-in$/, { timeout: 15_000 });
    await expect(second).toHaveURL(/\/sign-in$/, { timeout: 15_000 });
    await Promise.all([third.close(), fourth.close()]);

    // The first tab is unchanged, even after a refresh
    await first.reload();
    await expect(first.getByText('Test Lathi A').first()).toBeVisible();
    await expect(first.getByText('Test Lathi B')).toHaveCount(0);

    // A sign-out that is cancelled changes nothing
    await first.getByRole('button', { name: 'Sign out', exact: true }).click();
    await first.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(first.getByText('Test Lathi A').first()).toBeVisible();
  } finally {
    await ctx.close();
  }
});
