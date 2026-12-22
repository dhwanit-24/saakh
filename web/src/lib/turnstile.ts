import { useCallback, useRef, useState } from 'react';

// Cloudflare Turnstile: the bot check before a staff phone gets its session. Supabase checks the token.
// A token works once and lasts 5 minutes, so the screen resets the widget after every use.

type Turnstile = {
  render: (el: HTMLElement, options: {
    sitekey: string;
    appearance?: 'always' | 'execute' | 'interaction-only';
    callback?: (token: string) => void;
    'expired-callback'?: () => void;
    'error-callback'?: () => boolean | void;
  }) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window { turnstile?: Turnstile }
}

const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
// Cloudflare's public always-pass test key, only for `npm run dev` and the test site (`--mode staging`),
// because the test Supabase project holds the matching test secret. The real build needs VITE_TURNSTILE_SITE_KEY.
const TEST_KEY = import.meta.env.DEV || import.meta.env.MODE === 'staging';
const SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY || (TEST_KEY ? '1x00000000000000000000AA' : '');

const SWITCHED_OFF = 'Staff sign-in is switched off right now. Ask Saakh.';
const NO_SCRIPT = "Couldn't load the security check. Check your internet, then try again.";
const FAILED = "Couldn't check this phone. Try again.";

// getToken() rejects with this; its message is ready to show on screen.
export class CheckError extends Error {}

let loading: Promise<Turnstile> | null = null;
function loadScript(): Promise<Turnstile> {
  return loading ??= new Promise<Turnstile>((ok, fail) => {
    const s = document.createElement('script');
    s.src = SRC;
    s.async = true;
    s.onload = () => (window.turnstile ? ok(window.turnstile) : fail(new Error('turnstile missing')));
    // Forget a failed load, so the next try (internet back) loads it again.
    s.onerror = () => { loading = null; s.remove(); fail(new Error('turnstile did not load')); };
    document.head.appendChild(s);
  });
}

type Waiter = { ok: (token: string) => void; no: (e: Error) => void };

export function useTurnstile() {
  const el = useRef<HTMLDivElement | null>(null);
  const id = useRef<string | null>(null);
  const token = useRef<string | null>(null);
  const waiters = useRef<Waiter[]>([]);
  const [problem, setProblem] = useState<string | null>(SITE_KEY ? null : SWITCHED_OFF);

  const fail = useCallback((text: string) => {
    token.current = null;
    setProblem(text);
    waiters.current.splice(0).forEach(w => w.no(new CheckError(text)));
  }, []);

  const start = useCallback(async () => {
    const node = el.current;
    if (!node || id.current || !SITE_KEY) return;
    let ts: Turnstile;
    try { ts = await loadScript(); }
    catch { if (el.current === node) fail(NO_SCRIPT); return; }
    if (el.current !== node || id.current) return; // the box left the page, or another start() got there first
    id.current = ts.render(node, {
      sitekey: SITE_KEY,
      appearance: 'interaction-only',
      callback: t => { token.current = t; setProblem(null); waiters.current.splice(0).forEach(w => w.ok(t)); },
      'expired-callback': () => { token.current = null; },
      'error-callback': () => { fail(FAILED); return true; },
    });
  }, [fail]);

  // The element to render the widget into. Nothing shows unless Cloudflare wants a tap.
  const box = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    el.current = node;
    start();
    return () => {
      el.current = null;
      if (id.current) window.turnstile?.remove(id.current);
      id.current = null;
      token.current = null;
    };
  }, [start]);

  const getToken = useCallback((): Promise<string> => {
    if (!SITE_KEY) return Promise.reject(new CheckError(SWITCHED_OFF));
    if (token.current) return Promise.resolve(token.current);
    return new Promise<string>((ok, no) => {
      const w: Waiter = { ok: t => { clearTimeout(timer); ok(t); }, no: e => { clearTimeout(timer); no(e); } };
      const timer = setTimeout(() => {
        waiters.current = waiters.current.filter(x => x !== w);
        setProblem(FAILED);
        no(new CheckError(FAILED));
      }, 30_000);
      waiters.current.push(w);
      start(); // the script failed to load before: try again
    });
  }, [start]);

  // A used token is spent: drop it and let the widget fetch the next one.
  const reset = useCallback(() => {
    token.current = null;
    if (id.current) window.turnstile?.reset(id.current);
  }, []);

  return { box, getToken, reset, problem };
}
