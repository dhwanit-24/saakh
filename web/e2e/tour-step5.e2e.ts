import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { as, freshPhone, isPhone } from './helpers';

// Screenshots of every step 5 screen for the owner's review, into design/review/step5/ (open its index.html).
// Changes no data. Runs only when asked: $env:TOUR=1; npx.cmd playwright test e2e/tour-step5.e2e.ts --no-deps
// What the screen shows as it opens; on a long phone screen, a second picture scrolled to the bottom.
const snap = async (p: Page, info: TestInfo, name: string) => {
  await p.waitForLoadState('networkidle');
  await p.waitForTimeout(400);
  const path = (end = '') => `../design/review/step5/${info.project.name}-${name}${end}.png`;
  await p.screenshot({ path: path() });
  const long = await p.evaluate(() => document.documentElement.scrollHeight > innerHeight + 40);
  if (isPhone(info) && long) {
    await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await p.waitForTimeout(300);
    await p.screenshot({ path: path('-bottom') });
    await p.evaluate(() => scrollTo(0, 0));
  }
};

test('step 5 tour', async ({ browser }, info) => {
  test.skip(!process.env.TOUR, 'review screenshots only: set TOUR=1');
  const phone = isPhone(info);
  const b = await as(browser, 'ownerB', info);

  await b.goto('/check');
  await snap(b, info, '01-check');
  await b.getByLabel('Phone, name, GST, bank or Aadhaar last 4').fill('98150');
  await b.getByRole('button', { name: 'Search', exact: true }).click();
  await snap(b, info, '02-check-incomplete');

  await b.goto('/check?q=rahul');
  await expect(b.getByText(/people found/)).toBeVisible();
  await snap(b, info, '03-check-results');

  const nobody = freshPhone();
  await b.goto(`/check?q=${nobody}`);
  await expect(b.getByText(/No locks for/)).toBeVisible();
  await snap(b, info, '04-check-nothing-found');

  await b.goto('/check?q=9815000001');
  if (phone) await b.locator('.row', { hasText: 'Rahul Mane' }).first().click();
  await expect(b.getByRole('region', { name: 'Status' })).toBeVisible();
  await expect(b.locator('.avatar.lg img')).toBeVisible();
  await snap(b, info, '05-record-other-lathi');
  await b.getByRole('button', { name: /Test Lathi A/ }).click();
  await snap(b, info, '06-lathi-page');
  await b.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await b.getByRole('button', { name: 'Lock this person' }).click();
  await snap(b, info, '07-lock-this-person');
  await b.keyboard.press('Escape');

  await b.goto('/lock-new');
  await snap(b, info, '08-lock-new');
  await b.getByRole('button', { name: 'Check and lock' }).click();
  await snap(b, info, '09-lock-new-errors');
  await b.goto('/lock-new');
  await b.getByLabel('Full name').fill('Suresh Jadhav');
  await b.getByLabel('Mobile number').fill(freshPhone());
  await b.getByRole('button', { name: 'Check and lock' }).click();
  await expect(b.getByText('Add Aadhaar, GST or bank?')).toBeVisible();
  await snap(b, info, '10-lock-new-prompt');

  await b.goto('/lock-new');
  await b.getByLabel('Full name').fill('Rahul Patil');
  await b.getByLabel('Mobile number').fill('9815000001');
  await b.getByLabel('Aadhaar, last 4 digits').fill('1111');
  await b.getByRole('button', { name: 'Check and lock' }).click();
  await expect(b.getByRole('heading', { name: 'Already in Saakh' })).toBeVisible();
  await snap(b, info, '11-already-in-saakh');

  await b.goto('/lock-new');
  await b.getByLabel('Full name').fill('Rahul Mane');
  await b.getByLabel('Mobile number').fill(freshPhone());
  await b.getByLabel('Aadhaar, last 4 digits').fill('4821');
  await b.getByRole('button', { name: 'Check and lock' }).click();
  await expect(b.getByText('This may be the same person')).toBeVisible();
  await snap(b, info, '12-possible-match');

  // The lathi that added Rahul Mane: its own lock, Edit, and the full bank number in Edit
  const a = await as(browser, 'ownerA', info);
  await a.goto('/check?q=9815000001');
  if (phone) await a.locator('.row', { hasText: 'Rahul Mane' }).first().click();
  await expect(a.getByRole('heading', { name: 'Your lock' })).toBeVisible();
  await snap(a, info, '13-record-own-lock');
  await a.goto('/person/a49dbf50-df3b-40ad-8087-f0238c50ceae/edit'); // Rahul Mane, added by Test Lathi A
  await expect(a.getByRole('button', { name: 'Save changes' })).toBeVisible();
  await snap(a, info, '14-edit-customer');
});
