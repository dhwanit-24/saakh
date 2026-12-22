import { expect, test, type Page } from '@playwright/test';
import { addYears, todayIST } from '../src/lib/dates';
import { as, isPhone, pickDate, shot } from './helpers';

const plusDays = (n: number) => new Date(Date.parse(`${todayIST()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function openLathi(admin: Page, phone: boolean, name: string) {
  await admin.goto('/admin/lathis');
  await admin.getByLabel('Search lathis').fill(name);
  if (phone) await admin.locator('.row', { hasText: name }).click();
}

async function setPaidUntil(admin: Page, phone: boolean, date: string) {
  await openLathi(admin, phone, 'Test Lathi A');
  await admin.getByRole('button', { name: /^(Extend|Restore)$/ }).first().click();
  await pickDate(admin, date);
  await admin.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText(/paid until/)).toBeVisible();
}

// Step 7: the reminder 15 days before the plan runs out, a paused lathi is fully blocked, and Saakh restores it.
test('payment reminder, paused plan, restored', async ({ browser }, info) => {
  const phone = isPhone(info);
  const admin = await as(browser, 'admin', info);
  const owner = await as(browser, 'ownerA', info);
  try {
    await setPaidUntil(admin, phone, plusDays(10));
    await owner.goto('/home');
    await expect(owner.getByText('Your plan ends in 10 days')).toBeVisible();
    await expect(owner.getByRole('link', { name: 'Pay on WhatsApp' })).toHaveAttribute('href', /wa\.me\/919313884399/);
    await shot(owner, info, 'plan-01-reminder');

    // Paused for the subscription: asked to pay
    await openLathi(admin, phone, 'Test Lathi A');
    await admin.getByRole('button', { name: 'Suspend' }).first().click();
    await admin.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
    await expect(admin.getByText('Write why, or tick “Subscription expired”.')).toBeVisible(); // a pause always says why
    await admin.getByRole('dialog').getByLabel('Subscription expired').check();
    await admin.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
    await expect(admin.getByText('Test Lathi A suspended')).toBeVisible();
    await owner.goto('/check?q=9815000001');
    await expect(owner).toHaveURL(/plan-ended/);
    await expect(owner.getByRole('heading', { name: 'Your Saakh plan is paused' })).toBeVisible();
    await expect(owner.getByRole('link', { name: 'Pay on WhatsApp' })).toBeVisible();
    await shot(owner, info, 'plan-02-paused');

    // Paused for another reason: the reason, and "contact Saakh", never "pay"
    await setPaidUntil(admin, phone, plusDays(10));
    await openLathi(admin, phone, 'Test Lathi A');
    await admin.getByRole('button', { name: 'Suspend' }).first().click();
    await admin.getByRole('dialog').getByLabel('Reason').fill('Playwright check: complaints');
    await admin.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
    await expect(admin.getByText('Test Lathi A suspended')).toBeVisible();
    await owner.goto('/home');
    await expect(owner.getByRole('heading', { name: 'Saakh has paused Test Lathi A' })).toBeVisible();
    await expect(owner.getByText('Reason: Playwright check: complaints')).toBeVisible();
    await expect(owner.getByRole('link', { name: 'Message Saakh on WhatsApp' })).toBeVisible();
    await expect(owner.getByRole('link', { name: 'Pay on WhatsApp' })).toHaveCount(0);
    await shot(owner, info, 'plan-03-paused-other');
  } finally {
    await setPaidUntil(admin, phone, addYears(todayIST(), 1));
  }
  await owner.goto('/home');
  await expect(owner.getByRole('heading', { name: /Namaste/ })).toBeVisible();
  await expect(owner.getByText(/Your plan ends/)).toHaveCount(0);
});

// The hourly record limit shows plainly, and the "You're offline" notice comes and goes.
test('hourly limit and offline', async ({ browser }, info) => {
  const admin = await as(browser, 'admin', info);
  const owner = await as(browser, 'ownerB', info);
  const setLimit = async (n: string) => {
    await admin.goto('/admin/settings');
    await admin.getByLabel('Record opens per person per hour').fill(n);
    if (isPhone(info)) await admin.getByRole('button', { name: 'Save settings' }).click();
    else await admin.locator('form', { has: admin.getByLabel('Record opens per person per hour') }).getByRole('button', { name: 'Save' }).click();
    await expect(admin.getByText(/Saved|Nothing changed/)).toBeVisible();
  };
  await admin.goto('/admin/settings');
  const before = await admin.getByLabel('Record opens per person per hour').inputValue(); // put back exactly this afterwards
  try {
    await setLimit('1');
    await owner.goto('/check?q=rahul');
    await owner.locator('.row', { hasText: 'Rahul Mane' }).first().click();
    await expect(owner.getByText('Hourly limit reached')).toBeVisible();
    await shot(owner, info, 'limit-01-records');
  } finally {
    await setLimit(before || '100');
  }

  await owner.goto('/home');
  await owner.context().setOffline(true);
  await expect(owner.getByText("You're offline")).toBeVisible();
  await shot(owner, info, 'offline-01');
  await owner.context().setOffline(false);
  await expect(owner.getByText("You're offline")).toHaveCount(0);
});
