import { expect, test } from '@playwright/test';
import { as, isPhone } from './helpers';

// The owner's layout requests (2026-12-21): no visible scrollbars, long hints end in "…", and on a PC the menus
// stay put while the page scrolls, with list and details scrolling on their own.
test('scrollbars hidden, menus stay put, long hints end in …', async ({ browser }, info) => {
  const admin = await as(browser, 'admin', info);
  await admin.goto('/admin/activity');
  await expect(admin.getByRole('heading', { level: 1, name: 'Activity log' })).toBeVisible();
  expect(await admin.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth)).toBe('none');
  test.skip(isPhone(info), 'the menus that stay put are the PC layout');

  // Admin: the left menu stays at the top while the activity list scrolls
  await admin.waitForFunction(() => document.documentElement.scrollHeight > innerHeight + 200); // the list has loaded
  await admin.mouse.move(800, 500);
  await admin.mouse.wheel(0, 3000);
  await admin.waitForTimeout(500);
  expect(await admin.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect((await admin.locator('nav.side').boundingBox())!.y).toBe(0);
  await expect(admin.getByRole('link', { name: /^Settings/ })).toBeInViewport();
  await admin.screenshot({ path: `e2e/shots/${info.project.name}-layout-01-admin-scrolled.png` }); // what the eye sees, mid-scroll

  // A long hint in a narrow box ends in "…"
  await admin.goto('/admin/records');
  expect(await admin.getByLabel('Mobile, name, GST or bank account').evaluate(e => getComputedStyle(e).textOverflow)).toBe('ellipsis');

  // Owner: the top menu stays; on Check, the list and the record scroll on their own
  const owner = await as(browser, 'ownerA', info);
  await owner.goto('/check?q=rahul');
  await expect(owner.locator('.split > aside')).toBeVisible();
  for (const side of ['.split > aside', '.split > .pc-record']) {
    expect(await owner.locator(side).evaluate(e => getComputedStyle(e).overflowY)).toBe('auto');
  }
  await owner.goto('/lathi');
  await expect(owner.getByText('Get help')).toBeVisible();
  await owner.waitForFunction(() => document.documentElement.scrollHeight > innerHeight + 50);
  await owner.mouse.move(800, 500);
  await owner.mouse.wheel(0, 3000);
  await owner.waitForTimeout(800);
  expect(await owner.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect((await owner.locator('.pc-top').boundingBox())!.y).toBe(0);
  await expect(owner.locator('.toc')).toBeInViewport();
  await owner.screenshot({ path: `e2e/shots/${info.project.name}-layout-02-lathi-scrolled.png` });
});
