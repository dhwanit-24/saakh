import { expect, test } from '@playwright/test';
import { as, freshName, freshPhone, isPhone, search, shot } from './helpers';

// Steps 5 and 6: one lathi locks a new customer, another lathi finds them, calls the first lathi, locks too,
// and both unlock when the customer pays back.
test('a lock is found, shared and paid back', async ({ browser }, info) => {
  const phone = freshPhone();
  const name = freshName(isPhone(info) ? 'Vikas' : 'Vikram', phone);

  // Owner A locks a new person, with a photo
  const a = await as(browser, 'ownerA', info);
  await a.goto('/lock-new');
  await a.getByLabel('Full name').fill(name);
  await a.getByLabel('Mobile number').fill(phone);
  await a.setInputFiles('#photo-pick', 'public/example-person.jpg');
  await expect(a.getByRole('button', { name: 'Remove' })).toBeVisible();
  await a.getByLabel('Aadhaar, last 4 digits').fill(phone.slice(-4));
  await a.getByLabel('Site location').fill('Wakad, Pune');
  await a.getByLabel('Note for other lathis').fill('Took 90 props, stopped answering calls.');
  await a.getByRole('button', { name: 'Check and lock' }).click();
  await expect(a.getByText('Locked. Other lathis now see your lock.')).toBeVisible();
  await expect(a).toHaveURL(/\/person\//);
  await expect(a.getByText('Locked by 1 lathi')).toBeVisible();
  await expect(a.getByRole('heading', { name: 'Your lock' })).toBeVisible();
  await shot(a, info, '01-a-locked-new');

  // Owner B finds them by mobile and sees A's lock, with the photo
  const b = await as(browser, 'ownerB', info);
  await search(b, phone);
  await expect(b.getByText('Locked by 1 lathi').first()).toBeVisible();
  if (isPhone(info)) await b.locator('.row', { hasText: name }).first().click();
  await expect(b.getByRole('heading', { name })).toBeVisible();
  await expect(b.locator('.avatar.lg img')).toBeVisible();
  await shot(b, info, '02-b-record');

  // A's lathi page: call or WhatsApp, their note and their history with this person
  await b.getByRole('button', { name: /Test Lathi A/ }).click();
  const page = b.getByRole('dialog');
  await expect(page.getByRole('link', { name: 'Call' })).toHaveAttribute('href', /^tel:/);
  await expect(page.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /wa\.me/);
  await expect(page.getByText('Took 90 props')).toBeVisible();
  await shot(b, info, '03-b-lathi-page');
  await page.getByRole('button', { name: 'Close' }).click();

  // B locks them too
  await b.getByRole('button', { name: 'Lock this person' }).click();
  await b.getByRole('dialog').getByLabel('Note for other lathis').fill('Rent for 40 plates not paid.');
  await b.getByRole('dialog').getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(b.getByText('Locked. Other lathis now see your lock.')).toBeVisible();
  await expect(b.getByText('Locked by 2 lathis')).toBeVisible();

  // A now sees B's lock, and can no longer edit the person (another lathi relies on the details)
  await a.reload();
  await expect(a.getByText('Locked by 2 lathis')).toBeVisible();
  await expect(a.getByRole('button', { name: /Test Lathi B/ })).toBeVisible();
  await expect(a.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await shot(a, info, '04-a-two-locks');

  // A unlocks: paid back. B's lock stays.
  await a.getByRole('button', { name: 'Unlock' }).click();
  const sheet = a.getByRole('dialog');
  await expect(sheet.getByLabel('Paid back')).toBeChecked();
  await sheet.getByLabel('Note').fill('Paid in full');
  await sheet.getByRole('button', { name: 'Unlock' }).click();
  await expect(a.getByText('Locked by 1 lathi')).toBeVisible();
  await expect(a.getByText('paid back').first()).toBeVisible();

  // It shows in A's Locked tab under Unlocked
  await a.goto('/locked?view=unlocked');
  await expect(a.locator('.row', { hasText: name }).getByText('Paid back')).toBeVisible();
  await shot(a, info, '05-a-unlocked-list');

  // B unlocks too: now everyone sees "Paid back"
  await b.reload();
  if (isPhone(info)) await expect(b.getByRole('heading', { name })).toBeVisible();
  else await b.locator('.row', { hasText: name }).first().click();
  await b.getByRole('button', { name: 'Unlock' }).click();
  await b.getByRole('dialog').getByRole('button', { name: 'Unlock' }).click();
  await expect(b.getByRole('region', { name: 'Status' }).getByText('Paid back')).toBeVisible();
  await shot(b, info, '06-b-paid-back');
});
