// Draws the home-screen icons (white "सा" on steel blue) into public/icons/. Run from web/: node scripts/make-icons.mjs
// Uses Playwright's Chrome and the Noto Sans Devanagari file that is already installed; the PNGs are committed.
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const font = readFileSync(new URL('../node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-600-normal.woff2', import.meta.url)).toString('base64');
const out = new URL('../public/icons/', import.meta.url);
mkdirSync(out, { recursive: true });

// fit: the share of the icon the letters' ink may fill. Maskable icons keep the ink inside the middle 80% circle,
// so Android's round or squircle crop never cuts it.
const ICONS = [
  { file: 'icon-192.png', size: 192, fit: { w: 0.64, h: 0.56 } },
  { file: 'icon-512.png', size: 512, fit: { w: 0.64, h: 0.56 } },
  { file: 'apple-touch-icon.png', size: 180, fit: { w: 0.64, h: 0.56 } },
  { file: 'icon-maskable-512.png', size: 512, fit: { diagonal: 0.62 } },
];

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
// The font is embedded, so it always loads; the drawing waits for it before measuring.
await page.setContent(`<style>@font-face { font-family: Noto; font-weight: 600; src: url(data:font/woff2;base64,${font}) format('woff2'); }</style>
  <span style="font: 600 20px Noto">सा</span>`);
await page.evaluate(() => document.fonts.ready);

for (const { file, size, fit } of ICONS) {
  const png = await page.evaluate(({ size, fit }) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.fillStyle = '#1f5fa8';
    g.fillRect(0, 0, size, size);
    // Measure the ink at 100px, scale it to fit, then centre the ink box (not the text line) in the square.
    g.font = '600 100px Noto';
    let m = g.measureText('सा');
    const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    const scale = fit.diagonal ? (fit.diagonal * size) / Math.hypot(w, h) : Math.min((fit.w * size) / w, (fit.h * size) / h);
    g.font = `600 ${100 * scale}px Noto`;
    m = g.measureText('सा');
    const x = size / 2 - (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2;
    const y = size / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    g.fillStyle = '#ffffff';
    g.fillText('सा', x, y);
    return c.toDataURL('image/png').split(',')[1];
  }, { size, fit });
  writeFileSync(new URL(file, out), Buffer.from(png, 'base64'));
  console.log(`${file} ${size}x${size}`);
}
await browser.close();
