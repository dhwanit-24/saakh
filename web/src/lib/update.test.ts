import { describe, expect, it } from 'vitest';
import { isNewer, mainScript } from './update';

const page = (name: string) =>
  `<!doctype html><html><head><link rel="modulepreload" crossorigin href="/assets/vendor-Ab12.js">` +
  `<script type="module" crossorigin src="/assets/${name}"></script></head><body><div id="root"></div></body></html>`;

describe('a newer version on the site', () => {
  it('reads the main script a built page loads (not a preload link)', () => {
    expect(mainScript(page('index-KYxBlTCg.js'))).toBe('/assets/index-KYxBlTCg.js');
  });

  it('is newer when the site loads another main script', () => {
    expect(isNewer(page('index-NEW123.js'), '/assets/index-OLD456.js')).toBe(true);
  });

  it('is not newer when it is the same version', () => {
    expect(isNewer(page('index-SAME.js'), '/assets/index-SAME.js')).toBe(false);
  });

  it('never reloads on a page it cannot read (an error page, the dev server)', () => {
    expect(isNewer('<html>Service unavailable</html>', '/assets/index-OLD456.js')).toBe(false);
    expect(isNewer(page('index-NEW123.js'), null)).toBe(false);
  });
});
