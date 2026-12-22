import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { as, isPhone } from './helpers';

// Screenshots of the pre-pilot pages for the owner's review, into design/review/prepilot/. Changes no data.
// Runs only when asked: $env:TOUR=1; npx.cmd playwright test e2e/tour-prepilot.e2e.ts --no-deps
const snap = async (p: Page, info: TestInfo, name: string, full = true) => {
  await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); // the Cloudflare check never goes quiet
  await p.waitForTimeout(500);
  await p.screenshot({ path: `../design/review/prepilot/${info.project.name}-${name}.png`, fullPage: full });
};

test('pre-pilot tour', async ({ browser }, info) => {
  test.skip(!process.env.TOUR, 'review screenshots only: set TOUR=1');
  const v = await (await browser.newContext({ ...info.project.use })).newPage();
  await v.goto('/sign-in');
  await snap(v, info, '01-sign-in', false);
  await v.goto('/privacy');
  await expect(v.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
  await snap(v, info, '02-privacy');
  await v.goto('/terms');
  await snap(v, info, '03-terms');
  await v.goto('/staff');
  await snap(v, info, '04-staff-sign-in', false);
  const o = await as(browser, 'ownerA', info);
  await o.goto('/lathi');
  await snap(o, info, '05-lathi-help-links', isPhone(info));
  await o.goto('/help');
  await snap(o, info, '06-get-help');
});
