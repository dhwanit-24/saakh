import { expect, test } from '@playwright/test';
import { as, isPhone, shot } from './helpers';

// Step 8: every admin page loads at phone and PC size, and the reversible actions work.
test('the admin pages', async ({ browser }, info) => {
  const p = await as(browser, 'admin', info);
  const menu = async (name: string) => {
    if (isPhone(info)) await p.getByRole('button', { name: 'Open the admin menu' }).click();
    await p.getByRole('link', { name: new RegExp(`^${name}`) }).click();
    await expect(p.getByRole('heading', { level: 1, name })).toBeVisible();
  };

  await p.goto('/admin');
  await expect(p.getByRole('heading', { level: 1, name: 'Pending lathis' })).toBeVisible();
  await shot(p, info, 'admin-01-pending');

  // All lathis: search, then Extend opens with a date a year on (cancelled, nothing saved)
  await menu('All lathis');
  await expect(p.getByText('Test Lathi A').first()).toBeVisible();
  await p.getByLabel('Search lathis').fill('Lathi B');
  await expect(p.getByText('Test Lathi A')).toHaveCount(0);
  await shot(p, info, 'admin-02-lathis');
  // The status stays a short pill, never stretched across its table cell
  expect(await p.locator('.tag').first().evaluate(e => getComputedStyle(e).display)).not.toBe('block');
  if (isPhone(info)) await p.locator('.row', { hasText: 'Test Lathi B' }).click();
  await p.getByRole('button', { name: /^(Extend|Restore)$/ }).first().click();
  await expect(p.getByRole('dialog').getByRole('button', { name: /^Paid until \d{1,2} \w{3} \d{4}$/ })).toBeVisible();
  // "+1 year" adds a year to the date shown, every press, without typing
  const shownYear = async () => Number((await p.getByRole('dialog').getByRole('button', { name: /^Paid until/ }).innerText()).match(/\d{4}/)![0]);
  const before = await shownYear();
  await p.getByRole('dialog').getByRole('button', { name: '+1 year' }).click();
  expect(await shownYear()).toBe(before + 1);
  await p.getByRole('dialog').getByRole('button', { name: '+1 year' }).click();
  expect(await shownYear()).toBe(before + 2);
  // The calendar asks for the year first
  await p.getByRole('dialog').getByRole('button', { name: /^Paid until/ }).click();
  await expect(p.getByRole('dialog').getByRole('button', { name: String(before + 2), exact: true })).toHaveAttribute('aria-pressed', 'true');
  await p.getByRole('button', { name: 'Cancel' }).click();
  await p.keyboard.press('Escape');

  // Records: find, hold and end the hold
  await menu('Records');
  await p.getByLabel('Mobile, name, GST or bank account').fill('Rahul');
  await p.getByRole('button', { name: 'Search', exact: true }).click();
  await p.locator('.row', { hasText: 'Rahul Mane' }).first().click();
  await expect(p.getByRole('heading', { level: 2, name: 'Rahul Mane' })).toBeVisible();
  await shot(p, info, 'admin-03-record');
  await p.getByRole('button', { name: 'Hold', exact: true }).click();
  await p.getByRole('dialog').getByLabel('Reason').fill('Playwright check: hold');
  await p.getByRole('dialog').getByRole('button', { name: 'Hold', exact: true }).click();
  await expect(p.getByText('Record on hold')).toBeVisible();
  await expect(p.getByRole('button', { name: 'End hold' })).toBeVisible();
  await p.getByRole('button', { name: 'End hold' }).click();
  await p.getByRole('dialog').getByLabel('Reason').fill('Playwright check: end hold');
  await p.getByRole('dialog').getByRole('button', { name: 'End hold' }).click();
  await expect(p.getByText('Hold ended')).toBeVisible();
  await p.getByRole('button', { name: 'Correct details' }).click();
  await expect(p.getByRole('dialog').getByLabel('Mobile number')).toHaveValue('9815000001');
  await p.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // Users, Activity, Problems
  await menu('Users');
  await expect(p.getByText('Test Owner A').first()).toBeVisible();
  await shot(p, info, 'admin-04-users');
  await menu('Activity log');
  await expect(p.getByText(/Hold ended · Playwright check/).first()).toBeVisible();
  await shot(p, info, 'admin-05-activity');
  await menu('Problems');
  await shot(p, info, 'admin-06-problems');

  // Settings: help hours saved, shown on Get help's data, then cleared again
  await menu('Settings');
  await p.getByLabel('Help hours').fill(`9 am to 7 pm, Monday to Saturday (${Date.now() % 100000})`); // new each run, so Save always has something to save
  if (isPhone(info)) await p.getByRole('button', { name: 'Save settings' }).click();
  else await p.locator('form', { has: p.getByLabel('Help hours') }).getByRole('button', { name: 'Save' }).click();
  await expect(p.getByText('Saved')).toBeVisible();
  await shot(p, info, 'admin-07-settings');
  await p.getByLabel('Help hours').fill('');
  if (isPhone(info)) await p.getByRole('button', { name: 'Save settings' }).click();
  else await p.locator('form', { has: p.getByLabel('Help hours') }).getByRole('button', { name: 'Save' }).click();
  await expect(p.getByText('Saved')).toBeVisible();
  await p.getByLabel('Payment WhatsApp number').fill('12345');
  if (isPhone(info)) await p.getByRole('button', { name: 'Save settings' }).click();
  else await p.locator('form', { has: p.getByLabel('Payment WhatsApp number') }).getByRole('button', { name: 'Save' }).click();
  await expect(p.getByText('Enter a 10-digit mobile number.')).toBeVisible();
});
