import { test, type Page, type TestInfo } from '@playwright/test';
import { as } from './helpers';

// Screenshots of every phone screen at two Android widths (360 and 412), for the phone polish review.
// Read-only: it opens screens and popups and saves nothing. Into design/review/phone/<round>/ (git-ignored).
// Runs only when asked: $env:TOUR=1; $env:TOUR_ROUND='r1'; npx.cmd playwright test e2e/tour-phone.e2e.ts --project=phone
const SIZES = [{ width: 360, height: 780 }, { width: 412, height: 915 }];
const dir = () => `../design/review/phone/${process.env.TOUR_ROUND || 'r1'}`;
const misses: string[] = [];
test.use({ actionTimeout: 10_000, navigationTimeout: 20_000 });

async function snap(p: Page, name: string, full = true) {
  await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); // the Cloudflare check never goes quiet
  for (const s of SIZES) {
    await p.setViewportSize(s);
    await p.waitForTimeout(450); // popups finish opening
    await p.screenshot({ path: `${dir()}/${s.width}-${name}.png`, fullPage: full });
  }
}

// One step of the tour; a step that can't run is listed at the end instead of stopping the tour.
async function step(name: string, run: () => Promise<void>) {
  try { await run(); } catch (e) { misses.push(`${name}: ${(e as Error).message.split('\n')[0]}`); }
}

async function page(p: Page, url: string, name: string) {
  await p.goto(url);
  await snap(p, name);
}

test('phone tour', async ({ browser }, info: TestInfo) => {
  test.skip(!process.env.TOUR || info.project.name !== 'phone', 'review screenshots only: set TOUR=1, phone project');
  test.setTimeout(300_000);

  // Signed out
  const v = await (await browser.newContext({ ...info.project.use })).newPage();
  await step('sign-in', () => page(v, '/sign-in', '01-sign-in'));
  await step('staff', () => page(v, '/staff', '02-staff-sign-in'));
  await step('staff errors', async () => {
    await v.getByRole('button', { name: 'Sign in' }).click();
    await snap(v, '03-staff-sign-in-errors');
  });
  await step('privacy', () => page(v, '/privacy', '04-privacy'));
  await step('terms', () => page(v, '/terms', '05-terms'));

  // Owner
  const o = await as(browser, 'ownerA', info);
  await step('home', () => page(o, '/home', '10-home'));
  await step('check empty', () => page(o, '/check', '11-check'));
  await step('check results', async () => {
    await o.goto('/check?q=rahul');
    await o.getByText(/found|No locks for/).first().waitFor({ timeout: 20_000 });
    await snap(o, '12-check-results');
  });
  await step('check none', async () => {
    await o.goto('/check?q=zzqq');
    await o.getByText(/found|No locks for|No one/).first().waitFor({ timeout: 20_000 });
    await snap(o, '13-check-nothing');
  });
  let other = '';
  await step('record', async () => {
    await o.goto('/check?q=rahul');
    await o.locator('a.row').first().click();
    await o.waitForURL(/\/person\//);
    other = new URL(o.url()).pathname;
    await snap(o, '14-record');
  });
  await step('record locked-by', () => page(o, `${other}/locked-by`, '15-record-locked-by'));
  await step('record lathi card', async () => {
    // a record also locked by another lathi: $env:TOUR_SHARED = its id, else the first such 'rahul' result
    if (process.env.TOUR_SHARED) {
      await o.goto(`/person/${process.env.TOUR_SHARED}`);
      await o.locator('section[aria-labelledby="lb-h"] .list').locator('button, a').first().click();
      await snap(o, '16-record-lathi-card', false);
      return;
    }
    await o.goto('/check?q=rahul');
    const rows = o.locator('a.row');
    for (let i = 0; i < Math.min(6, await rows.count()); i++) {
      await o.goto('/check?q=rahul');
      await o.locator('a.row').nth(i).click();
      await o.waitForURL(/\/person\//);
      const card = o.locator('section[aria-labelledby="lb-h"] .list').locator('button, a').first();
      if (await card.count()) { await card.click(); await snap(o, '16-record-lathi-card', false); return; }
    }
    throw new Error('no record locked by another lathi');
  });
  await step('locked', () => page(o, '/locked', '17-locked'));
  let mine = '';
  await step('own record', async () => {
    await o.goto('/locked');
    await o.locator('a.row').first().click();
    await o.waitForURL(/\/person\//);
    mine = new URL(o.url()).pathname;
    await snap(o, '18-own-record');
  });
  await step('unlock popup', () => page(o, `${mine}/unlock`, '19-unlock'));
  await step('edit record', async () => {
    // one of your locks that your lathi added, so it can be edited: $env:TOUR_OWN = its id, else the first such lock
    if (process.env.TOUR_OWN) { await page(o, `/person/${process.env.TOUR_OWN}/edit`, '20-edit-record'); return; }
    for (let i = 0; i < 8; i++) {
      await o.goto('/locked');
      await o.locator('a.row').nth(i).click();
      await o.waitForURL(/\/person\//);
      const edit = o.getByRole('link', { name: 'Edit' });
      if (await edit.count()) { await edit.click(); await o.waitForURL(/\/edit$/); await snap(o, '20-edit-record'); return; }
    }
    throw new Error('no editable record in the first 8 locks');
  });
  await step('lock new', () => page(o, '/lock-new', '21-lock-new'));
  await step('lock new errors', async () => {
    await o.getByRole('button', { name: /Check and lock/ }).click();
    await snap(o, '22-lock-new-errors');
  });
  await step('lathi', () => page(o, '/lathi', '23-lathi'));
  await step('edit lathi', () => page(o, '/lathi/edit', '24-edit-lathi'));
  await step('add staff', () => page(o, '/lathi/add-staff', '25-add-staff'));
  await step('sign out popup', async () => {
    await o.goto('/lathi');
    await o.getByRole('button', { name: 'Sign out' }).click();
    await snap(o, '26-sign-out', false);
  });
  await step('help', () => page(o, '/help', '27-help'));

  // Admin
  const a = await as(browser, 'admin', info);
  await step('pending', () => page(a, '/admin/pending', '30-admin-pending'));
  await step('admin menu', async () => {
    await a.getByRole('button', { name: /menu/i }).first().click();
    await snap(a, '31-admin-menu', false);
  });
  await step('lathis', () => page(a, '/admin/lathis', '32-admin-lathis'));
  await step('lathi popup', async () => {
    await a.locator('.row', { hasText: 'Test Lathi A' }).first().click();
    await snap(a, '33-admin-lathi-popup', false);
  });
  await step('extend popup', async () => {
    await a.getByRole('dialog').getByRole('button', { name: /^(Extend|Restore)$/ }).first().click();
    await snap(a, '34-admin-extend', false);
    await a.getByRole('dialog').getByRole('button', { name: /^Paid until/ }).click();
    await snap(a, '35-admin-calendar', false);
  });
  await step('records', () => page(a, '/admin/records', '36-admin-records'));
  await step('records search', async () => {
    await a.getByLabel('Mobile, name, GST or bank account').fill('rahul');
    await a.keyboard.press('Enter');
    await a.waitForTimeout(1500);
    await snap(a, '37-admin-records-results');
  });
  await step('users', () => page(a, '/admin/users', '38-admin-users'));
  await step('activity', () => page(a, '/admin/activity', '39-admin-activity'));
  await step('problems', () => page(a, '/admin/problems', '40-admin-problems'));
  await step('settings', () => page(a, '/admin/settings', '41-admin-settings'));

  if (misses.length) console.log(`Steps not captured:\n${misses.join('\n')}`);
});
