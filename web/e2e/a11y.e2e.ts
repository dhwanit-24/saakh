import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { as, isPhone } from './helpers';

// Accessibility audit (axe, WCAG 2.2 A and AA) of the main screens at phone and PC size.
// Fails on serious or critical problems; smaller ones are printed.
// On a phone the bottom tab bar floats over the list until you scroll; axe counts a row under it as a too-small
// target. The bar itself is audited on Home; on other screens it is set aside, and the test below checks that the
// last row of a long list always scrolls clear of it.
async function audit(page: Page, where: string) {
  // Pages with the Cloudflare check never go fully quiet (it keeps talking to Cloudflare), so wait at most 8 seconds.
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  // Popups fade in: audit the finished screen, not a half-faded frame
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
  const bar = page.locator('.tabbar');
  if (where !== 'home' && await bar.count()) await bar.evaluate(el => { const b = el as HTMLElement; b.style.transition = 'none'; b.style.visibility = 'hidden'; }); // at once (the bar's return is delayed on purpose)
  const { violations, passes } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  console.log(`${where}: ${passes.length} rules passed, ${violations.length} problems`);
  for (const v of violations) console.log(`${where}: [${v.impact}] ${v.id} — ${v.help} (${v.nodes.length})`);
  return violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => `${where}: ${v.id} (${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(', ')})`);
}

test('no serious accessibility problems', async ({ browser }, info) => {
  test.setTimeout(180_000); // about 22 screens, each fully audited
  const found: string[] = [];
  const owner = await as(browser, 'ownerB', info);
  for (const [where, url] of [['home', '/home'], ['check', '/check?q=rahul'], ['lock new', '/lock-new'], ['locked', '/locked'],
    ['lathi', '/lathi'], ['help', '/help'], ['rules', '/rules'], ['privacy', '/privacy'], ['terms', '/terms']] as const) {
    await owner.goto(url);
    found.push(...await audit(owner, where));
  }
  await owner.goto('/locked');
  await owner.waitForLoadState('networkidle');
  await owner.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const clear = await owner.evaluate(() => {
    const rows = document.querySelectorAll('main .row');
    const bar = document.querySelector('.tabbar');
    return !rows.length || !bar || rows[rows.length - 1].getBoundingClientRect().bottom <= bar.getBoundingClientRect().top;
  });
  expect(clear, 'the last row of a long list scrolls clear of the tab bar').toBe(true);

  await owner.goto('/check?q=rahul');
  if (isPhone(info)) await owner.locator('.row', { hasText: 'Rahul Mane' }).first().click();
  await expect(owner.getByRole('region', { name: 'Status' })).toBeVisible();
  found.push(...await audit(owner, 'record'));
  await owner.getByRole('button', { name: 'Lock this person' }).click();
  found.push(...await audit(owner, 'lock sheet'));

  const admin = await as(browser, 'admin', info);
  for (const p of ['pending', 'lathis', 'records?q=rahul', 'users', 'activity', 'problems', 'settings']) {
    await admin.goto(`/admin/${p}`);
    found.push(...await audit(admin, `admin ${p}`));
  }

  const signedOut = await browser.newContext({ ...info.project.use });
  const visitor = await signedOut.newPage();
  for (const url of ['/sign-in', '/staff', '/rules', '/privacy', '/terms']) { await visitor.goto(url); found.push(...await audit(visitor, url)); }

  expect(found).toEqual([]);
});
