// A Saakh tab or the home-screen app can stay open for days and keeps the code it first loaded (found in phone
// testing, 2026-12-22). When someone comes back to Saakh and the site has a newer version, the new one is loaded:
// at once, unless a form on screen has something typed in it; then at the next screen change, so nothing is lost.

// The main script a built index.html loads, e.g. "/assets/index-KYxBlTCg.js". Each deploy changes its name.
export const mainScript = (html: string): string | null => /<script[^>]*\ssrc="(\/assets\/index-[^"]+\.js)"/.exec(html)?.[1] ?? null;

// True when the site's page loads another main script than this tab does.
export const isNewer = (siteHtml: string, mine: string | null) => {
  const theirs = mainScript(siteHtml);
  return !!mine && !!theirs && theirs !== mine;
};

let stale = false;
let lastCheck = 0;
export const updateWaiting = () => stale;

// Something typed in a form (searches don't count: their text is kept per tab and comes back after a reload).
function typing() {
  return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('form input, form textarea')].some(f =>
    !['hidden', 'checkbox', 'radio', 'search', 'file'].includes(f.type) && f.enterKeyHint !== 'search' && f.value.trim() !== '');
}

async function check() {
  const mine = document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') ?? null;
  if (!mine || stale || Date.now() - lastCheck < 60_000) return; // at most once a minute
  lastCheck = Date.now();
  try {
    const res = await fetch('/', { cache: 'no-store' });
    if (!res.ok || !isNewer(await res.text(), mine)) return;
    stale = true;
    if (!typing()) window.location.reload();
  } catch { /* offline: the next return checks again */ }
}

// Built site only (the dev server has no /assets/ script). Runs when Saakh is shown again.
export function watchForUpdates() {
  if (!import.meta.env.PROD) return;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  window.addEventListener('pageshow', e => { if (e.persisted) check(); });
}
