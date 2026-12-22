import { expect, test, type Page } from '@playwright/test';
import { as, freshPhone, isPhone } from './helpers';

// Phone polish (2026-12-21): every hint fits its box on an Android phone, and popups slide in and out smoothly.

// Hints that don't fit their box at the current width: "hint (needs > has)".
const misfits = (p: Page) => p.evaluate(async () => {
  await document.fonts.ready;
  const ctx = document.createElement('canvas').getContext('2d')!;
  return [...document.querySelectorAll<HTMLInputElement>('input[placeholder]')].filter(i => i.offsetParent && !i.value).map(i => {
    const cs = getComputedStyle(i);
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const need = ctx.measureText(i.placeholder).width;
    const room = i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return need > room ? `${i.placeholder} (${Math.ceil(need)} > ${Math.floor(room)})` : '';
  }).filter(Boolean);
});

test('every hint fits its box at 360 and 412 px', async ({ browser }, info) => {
  test.skip(!isPhone(info), 'phone widths');
  test.setTimeout(180_000);
  const pages: [Page, string][] = [];
  const v = await (await browser.newContext({ ...info.project.use })).newPage();
  const o = await as(browser, 'ownerA', info);
  const a = await as(browser, 'admin', info);
  pages.push([v, '/staff']);
  for (const u of ['/home', '/check', '/locked', '/lock-new', '/lathi/edit', '/lathi/add-staff']) pages.push([o, u]);
  for (const u of ['/admin/lathis', '/admin/records', '/admin/users', '/admin/settings']) pages.push([a, u]);
  const bad: string[] = [];
  for (const [p, url] of pages) {
    await p.goto(url);
    await p.getByRole('heading', { level: 1 }).first().waitFor();
    await p.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {}); // the Cloudflare check never goes quiet
    for (const width of [360, 412]) {
      await p.setViewportSize({ width, height: 800 });
      for (const m of await misfits(p)) bad.push(`${width} ${url}: ${m}`);
    }
  }
  expect(bad).toEqual([]);
});

test('popups slide in and out, close by drag or Esc, and hold the page still', async ({ browser }, info) => {
  const o = await as(browser, 'ownerA', info);
  await o.goto('/lathi');
  const box = isPhone(info) ? '.sheet' : '.dialog';
  const open = async () => {
    await o.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(o.getByRole('dialog', { name: 'Sign out?' })).toBeVisible();
  };

  // Opening plays an animation, and the page behind can't scroll
  await open();
  expect(await o.locator(`${box}:not(.leaving)`).evaluate(e => e.getAnimations().length)).toBeGreaterThan(0);
  expect(await o.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe('hidden');

  // Closing: the popup is gone for screen readers and tests at once, while a lifeless copy slides out and then goes
  await o.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(o.getByRole('dialog')).toHaveCount(0);
  await expect(o.locator(`${box}.leaving`)).toHaveCount(1);
  await expect(o.locator(`${box}.leaving`)).toHaveAttribute('aria-hidden', 'true');
  await expect(o.locator('.leaving')).toHaveCount(0, { timeout: 2000 });
  expect(await o.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe('hidden');

  // Esc closes it (on Android, the back gesture sends the same close request), and the page stays
  await open();
  await o.keyboard.press('Escape');
  await expect(o.getByRole('dialog')).toHaveCount(0);
  await expect(o).toHaveURL(/\/lathi$/);

  if (isPhone(info)) {
    // A short drag on the title springs back; a long one closes the sheet
    await open();
    await o.waitForTimeout(400);
    const t = (await o.getByRole('dialog').getByRole('heading').boundingBox())!;
    const drag = async (dy: number, pause = 0) => {
      await o.mouse.move(t.x + 20, t.y + 10);
      await o.mouse.down();
      for (let i = 1; i <= 8; i++) { await o.mouse.move(t.x + 20, t.y + 10 + (dy * i) / 8); if (pause) await o.waitForTimeout(pause); }
      await o.mouse.up();
    };
    await drag(30, 25); // slow and short: springs back (a quick flick down would close it, as on any phone)
    await expect(o.getByRole('dialog')).toBeVisible();
    await drag(260);
    await expect(o.getByRole('dialog')).toHaveCount(0);
  }
});

test('with reduced motion, popups appear and go without moving', async ({ browser }, info) => {
  const ctx = await browser.newContext({ ...info.project.use, storageState: 'e2e/.auth/ownerA.json', reducedMotion: 'reduce' });
  const o = await ctx.newPage();
  await o.goto('/lathi');
  await o.getByRole('button', { name: 'Sign out', exact: true }).click();
  const box = o.locator(isPhone(info) ? '.sheet' : '.dialog');
  expect(await box.evaluate(e => e.getAnimations().length)).toBe(0);
  await o.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(o.locator('.leaving')).toHaveCount(0);
});

test('Back steps back instead of piling up screens', async ({ browser }, info) => {
  const v = await (await browser.newContext({ ...info.project.use })).newPage();
  await v.goto('/sign-in');
  await v.getByRole('link', { name: 'Privacy policy' }).first().click();
  await expect(v).toHaveURL(/\/privacy$/);
  await v.getByRole('button', { name: 'Back' }).click();
  await expect(v).toHaveURL(/\/sign-in$/);
  // It went back, so Forward returns to the policy (a pushed screen would have no Forward)
  await v.goForward();
  await expect(v).toHaveURL(/\/privacy$/);

  // Opened fresh (a pasted address), Back goes to its parent in its place
  const w = await (await browser.newContext({ ...info.project.use })).newPage();
  await w.goto('/staff');
  const before = await w.evaluate(() => history.length);
  await w.getByRole('button', { name: 'Back' }).click();
  await expect(w).toHaveURL(/\/sign-in$/);
  expect(await w.evaluate(() => history.length)).toBe(before); // replaced, not added
});

test('a tap anywhere in a field box, or on +91, puts the cursor in it', async ({ browser }, info) => {
  test.skip(!isPhone(info), 'touch');
  const v = await (await browser.newContext({ ...info.project.use })).newPage();
  await v.goto('/staff');
  const field = v.getByLabel('Your mobile number');
  const box = (await v.locator('.input', { has: field }).boundingBox())!;
  await v.mouse.click(box.x + box.width / 2, box.y + 4); // the top edge of the box
  await expect(field).toBeFocused();
  await v.getByRole('heading', { level: 1 }).click();
  await v.getByText('+91').click();
  await expect(field).toBeFocused();
});

test('a tall popup on a short phone screen fits and scrolls inside', async ({ browser }, info) => {
  test.skip(!isPhone(info), 'phone sheet');
  const a = await as(browser, 'admin', info);
  await a.setViewportSize({ width: 360, height: 560 });
  await a.goto('/admin/lathis');
  await a.locator('.row', { hasText: 'Test Lathi A' }).first().click();
  const sheet = a.locator('.sheet:not(.leaving)');
  await expect(sheet).toBeVisible();
  await a.waitForTimeout(500);
  const b = (await sheet.boundingBox())!;
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(await sheet.evaluate(e => e.scrollHeight > e.clientHeight && getComputedStyle(e).overflowY === 'auto')).toBe(true);
  await sheet.getByRole('button', { name: 'Close' }).scrollIntoViewIfNeeded();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(a.getByRole('dialog')).toHaveCount(0);
});

test('after a wrong staff PIN, Back still reaches Continue with Google', async ({ browser }, info) => {
  const v = await (await browser.newContext({ ...info.project.use })).newPage();
  await v.goto('/sign-in');
  await v.getByRole('link', { name: 'Sign in as staff' }).click();
  await v.getByLabel('Your mobile number').fill(freshPhone());
  await v.getByLabel('Digit 1').click();
  await v.keyboard.type('123456');
  await v.getByRole('button', { name: 'Sign in' }).click();
  await expect(v.getByText('Wrong mobile number or PIN.')).toBeVisible();
  await v.getByRole('button', { name: 'Back' }).click();
  await expect(v).toHaveURL(/\/sign-in$/);
  await expect(v.getByRole('button', { name: /Continue with Google/ })).toBeVisible();
});

// A tap on Sign out (touch, as on a real phone) always asks first; Cancel keeps you signed in.
test('Sign out asks first on a tap', async ({ browser }, info) => {
  const o = await as(browser, 'ownerA', info);
  await o.goto('/lathi');
  await expect(o.getByText('Test Lathi A').first()).toBeVisible();
  const signOut = o.getByRole('button', { name: 'Sign out', exact: true });
  if (isPhone(info)) await signOut.tap(); else await signOut.click();
  await expect(o.getByRole('dialog', { name: 'Sign out?' })).toBeVisible();
  await o.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(o.getByText('Test Lathi A').first()).toBeVisible(); // still signed in
});
