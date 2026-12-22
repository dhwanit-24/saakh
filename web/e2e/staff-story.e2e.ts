import { expect, test } from '@playwright/test';
import { as, freshName, freshPhone, isPhone, search, shot } from './helpers';

// Step 4 with steps 5–6: the owner makes a PIN for staff without Google, approves their phone, the staff member
// checks a customer (view only), and the owner removes them again.
test('staff without Google: PIN, approval, view only, removal', async ({ browser }, info) => {
  const owner = await as(browser, 'ownerA', info);
  const staffPhone = freshPhone();
  const customer = String(Number(staffPhone) + 1);
  const name = freshName('Ganesh', customer);

  // Leftovers from an earlier run that stopped half-way: remove test staff, unlock test customers
  await owner.goto('/lathi');
  await expect(owner.locator('.row', { hasText: 'Test Staff P' })).toBeVisible(); // the staff list has loaded
  for (let left = owner.locator('.row', { hasText: 'Sunil Kadam' }); await left.count(); ) {
    await left.first().click();
    await owner.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await owner.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(owner.getByRole('dialog')).toHaveCount(0);
    await owner.reload(); // read the list again before looking for the next one
    await expect(owner.locator('.row', { hasText: 'Test Staff P' })).toBeVisible();
  }
  await owner.goto('/locked');
  await owner.waitForLoadState('networkidle');
  for (let left = owner.locator('.row', { hasText: /^GP?Ganesh/ }); await left.count(); ) {
    await left.first().click();
    await owner.getByRole('button', { name: 'Unlock' }).click();
    await owner.getByRole('dialog').getByText('Added by mistake').click();
    await owner.getByRole('dialog').getByRole('button', { name: 'Unlock' }).click();
    await expect(owner.getByRole('status').getByText('Unlocked', { exact: true })).toBeVisible();
    await owner.goto('/locked');
    await owner.waitForLoadState('networkidle');
  }

  // A customer locked by the owner, for the staff member to find
  await owner.goto('/lock-new');
  await owner.getByLabel('Full name').fill(name);
  await owner.getByLabel('Mobile number').fill(customer);
  await owner.getByLabel('Aadhaar, last 4 digits').fill(customer.slice(-4));
  await owner.getByRole('button', { name: 'Check and lock' }).click();
  await expect(owner.getByText('Locked. Other lathis now see your lock.')).toBeVisible();

  // The owner makes a PIN
  await owner.goto('/lathi/add-staff');
  await owner.getByRole('button', { name: /They don't have Google/ }).click();
  await owner.getByLabel('Staff name').fill('Sunil Kadam');
  await owner.getByLabel('Their mobile number').fill(staffPhone);
  await owner.getByRole('button', { name: 'Make PIN' }).click();
  const pin = (await owner.locator('.figure-code').innerText()).replace(/\D/g, '');
  expect(pin).toMatch(/^\d{6}$/);
  await owner.getByRole('button', { name: 'Done' }).click();

  // The staff member signs in on their own phone with mobile and PIN, and waits
  const ctx = await browser.newContext({ ...info.project.use });
  const staff = await ctx.newPage();
  await staff.goto('/staff');
  await staff.getByLabel('Your mobile number').fill(staffPhone);
  await staff.getByLabel('Digit 1').click();
  await staff.keyboard.type(pin);
  await staff.getByRole('button', { name: 'Sign in' }).click();
  await expect(staff.getByText('Mobile and PIN are right')).toBeVisible();
  await shot(staff, info, 'staff-01-waiting');
  const number = (await staff.getByRole('region', { name: 'Your number' }).locator('.figure-code').innerText()).trim();
  expect(number).toMatch(/^[1-9][0-9]$/);

  // The owner sees the same number, then approves the new phone from Home
  await owner.goto('/home');
  const asking = owner.locator('.notice', { hasText: 'Sunil Kadam wants to sign in' });
  await expect(asking).toContainText(`which number their phone shows: ${number}`);
  await asking.getByRole('button', { name: 'Approve' }).click(); // opens the popup, which keeps this request
  const popup = owner.getByRole('dialog');
  await expect(popup.getByRole('region', { name: 'Number on their phone' })).toContainText(number);
  await popup.getByRole('button', { name: 'Approve' }).click();
  await expect(staff.getByRole('heading', { name: /Namaste/ })).toBeVisible({ timeout: 30_000 });

  // Staff can check and read a record, with no lock or unlock buttons
  await search(staff, customer);
  if (isPhone(info)) await staff.locator('.row', { hasText: name }).first().click();
  await expect(staff.getByRole('heading', { name: name })).toBeVisible();
  await expect(staff.getByRole('region', { name: 'Status' }).getByText('Locked by 1 lathi')).toBeVisible();
  await expect(staff.getByRole('button', { name: /Lock this person|Unlock/ })).toHaveCount(0);
  await expect(staff.getByRole('link', { name: 'Lock a new person' })).toHaveCount(0);
  await shot(staff, info, 'staff-02-record');
  await staff.goto('/locked');
  await expect(staff.locator('.row', { hasText: name })).toBeVisible();

  // The staff member is removed (phone run: by the owner; PC run: by the admin on Users); their phone is signed out
  if (isPhone(info)) {
    await owner.goto('/lathi');
    await owner.locator('.row', { hasText: 'Sunil Kadam' }).click();
    await owner.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await owner.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(owner.getByText('Sunil Kadam removed')).toBeVisible();
  } else {
    const admin = await as(browser, 'admin', info);
    await admin.goto('/admin/users');
    await admin.getByLabel('Search users').fill(staffPhone);
    await admin.locator('tr', { hasText: 'Sunil Kadam' }).getByRole('button', { name: 'Remove access' }).click();
    await admin.getByRole('dialog').getByLabel('Reason').fill('Playwright check: left the job');
    await admin.getByRole('dialog').getByRole('button', { name: 'Remove access' }).click();
    await expect(admin.getByText('Sunil Kadam removed')).toBeVisible();
    await shot(admin, info, 'staff-03-admin-removed');
  }
  await staff.goto('/check');
  await expect(staff.getByRole('link', { name: 'Sign in as staff' })).toBeVisible({ timeout: 15_000 });

  // Tidy: the owner unlocks the sample customer as added by mistake
  await owner.goto('/locked');
  await owner.locator('.row', { hasText: name }).click();
  await owner.getByRole('button', { name: 'Unlock' }).click();
  await owner.getByRole('dialog').getByText('Added by mistake').click();
  await owner.getByRole('dialog').getByRole('button', { name: 'Unlock' }).click();
  await expect(owner.getByRole('status').getByText('Unlocked', { exact: true })).toBeVisible();
});
