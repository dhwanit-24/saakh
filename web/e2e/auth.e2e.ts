import { expect, test } from '@playwright/test';
import { LOGINS, statePath } from './helpers';

// Signs each test login in once through the dev-only test sign-in box and keeps the session for the stories.
for (const who of Object.keys(LOGINS) as (keyof typeof LOGINS)[]) {
  test(`sign in: ${who}`, async ({ page }) => {
    const { email, password } = LOGINS[who];
    test.skip(!email || !password, `missing ${who} in .env.test.local`);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/sign-in');
    await page.getByLabel('Test email').fill(email!);
    await page.getByLabel('Test password').fill(password!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).not.toHaveURL(/sign-in/, { timeout: 40_000 }); // room for one quiet retry on a slow connection
    await page.waitForLoadState('networkidle');
    await page.context().storageState({ path: statePath(who) });
  });
}
