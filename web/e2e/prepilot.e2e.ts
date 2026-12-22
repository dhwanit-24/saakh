import { expect, test } from '@playwright/test';
import { as, isPhone } from './helpers';

// Before the pilot: the home-screen manifest and icons, and the privacy and terms pages for everyone.
const pngSize = (b: Buffer) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) }); // width and height from the PNG header

test('the manifest and every icon load at the right size', async ({ request }) => {
  const m = await (await request.get('/manifest.webmanifest')).json();
  expect(m).toMatchObject({ name: 'Saakh', short_name: 'Saakh', start_url: '/', display: 'standalone' });
  for (const icon of m.icons as { src: string; sizes: string }[]) {
    const r = await request.get(icon.src);
    expect(r.ok(), icon.src).toBe(true);
    const [w, h] = icon.sizes.split('x').map(Number);
    expect(pngSize(await r.body()), icon.src).toEqual({ w, h });
  }
  expect(m.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
  const apple = await request.get('/icons/apple-touch-icon.png');
  expect(pngSize(await apple.body())).toEqual({ w: 180, h: 180 });
  const html = await (await request.get('/')).text();
  for (const tag of ['rel="manifest"', 'rel="apple-touch-icon"', 'apple-mobile-web-app-title']) expect(html).toContain(tag);
});

test('privacy and terms open for anyone, and are linked where people look', async ({ browser }, info) => {
  const visitor = await (await browser.newContext({ ...info.project.use })).newPage();
  await visitor.goto('/sign-in');
  await visitor.getByRole('link', { name: 'Privacy policy' }).click();
  await expect(visitor).toHaveURL(/\/privacy$/);
  await expect(visitor.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
  await expect(visitor.getByText('93138 84399').first()).toBeVisible();
  await expect(visitor.getByText(/last 4/).first()).toBeVisible();
  await visitor.goto('/sign-in');
  await visitor.getByRole('link', { name: 'Terms' }).click();
  await expect(visitor).toHaveURL(/\/terms$/);
  await expect(visitor.getByRole('heading', { level: 1, name: /Terms/ })).toBeVisible();

  const owner = await as(browser, 'ownerB', info);
  await owner.goto('/lathi');
  await owner.getByRole('link', { name: 'Privacy policy' }).click();
  await expect(owner).toHaveURL(/\/privacy$/);
  await owner.getByRole('button', { name: 'Back' }).click();
  await expect(owner).toHaveURL(/\/lathi$/);
  await owner.getByRole('link', { name: 'Terms' }).click();
  await expect(owner).toHaveURL(/\/terms$/);
  if (isPhone(info)) await expect(owner.getByRole('heading', { level: 1, name: /Terms/ })).toBeVisible();
});
