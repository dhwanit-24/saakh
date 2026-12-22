import { createClient } from '@supabase/supabase-js';
import { LAST, TAB, forgetLast, freshSlot, inUse, keyOf, lockOf, pickSlot, seenOf, tidy } from './tabs';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

// False until web/.env.local has the project address and its publishable key.
export const configured = Boolean(url && key);

// This tab's own sign-in (see tabs.ts). Unit tests run without a browser and use one fixed slot.
// Site storage can be blocked (Safari "Block all cookies"): then the app still opens, with the session kept in
// memory by supabase-js, as before.
const browser = (() => { try { return typeof window !== 'undefined' && !!window.localStorage && !!window.sessionStorage; } catch { return false; } })();
export const slot = browser ? pickSlot(localStorage, sessionStorage) : 'test';
if (browser && navigator.locks) {
  // Held while this tab is open, so other tabs can see the account is still in use here.
  navigator.locks.request(lockOf(slot), { mode: 'shared' }, () => new Promise(() => {}));
  navigator.locks.query().then(q => tidy(localStorage, new Set((q.held ?? []).map(l => l.name!)), [slot, localStorage.getItem(LAST) ?? ''])).catch(() => {});
}
// Stamp this tab's slot whenever it is shown, so a tab kept open for days is never taken for a closed one.
if (browser) document.addEventListener('visibilitychange', () => { if (!document.hidden) localStorage.setItem(seenOf(slot), String(Date.now())); });

// PKCE: Google sends the browser back with a one-time code, which supabase-js swaps for a session.
// The session is kept in the browser, so a refresh keeps you signed in.
export const supabase = createClient(url || 'http://localhost', key || 'not-configured', {
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: keyOf(slot) },
});

// Remember this tab's account as the one a new tab continues.
export const markLast = () => { if (browser) localStorage.setItem(LAST, slot); };

// This tab leaves its account and starts again signed out on a slot of its own (a page load, so every screen
// starts clean). The session itself ends only if no other open tab uses it.
let leaving = false;
export const isLeaving = () => leaving;

// Other open tabs of this browser signed in to the same person with a sign-in of their own (another slot).
async function twinSlots(): Promise<string[]> {
  if (!browser || !navigator.locks) return [];
  const me = (await supabase.auth.getSession()).data.session?.user.id;
  if (!me) return [];
  const held = (await navigator.locks.query()).held ?? [];
  const slots = new Set(held.map(l => /^saakh-tab-([a-z0-9]+)$/.exec(l.name ?? '')?.[1]).filter((s): s is string => !!s && s !== slot));
  return [...slots].filter(s => { try { return JSON.parse(localStorage.getItem(keyOf(s)) ?? 'null')?.user?.id === me; } catch { return false; } });
}

// True when another open tab is signed in to this tab's account (through this sign-in, or one of its own).
export async function othersHere(): Promise<boolean> {
  if (!browser || !navigator.locks) return false;
  const held = (await navigator.locks.query()).held ?? [];
  return held.filter(l => l.name === lockOf(slot)).length > 1 || (await twinSlots()).length > 0;
}

// everyTab: end the account in every tab of this browser. Tabs on this sign-in are told at once; a tab with a
// sign-in of its own to the same person is signed out through that sign-in. supabase-js clears a sign-in here
// before it asks Saakh, so with no signal these tabs are still signed out.
export async function leaveTab(next = '/sign-in', everyTab = false) {
  leaving = true;
  const twins = everyTab ? await twinSlots() : [];
  if (everyTab || !(await othersHere())) {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error && browser && inUse(localStorage, slot)) localStorage.removeItem(keyOf(slot)); // no answer: forget it here anyway
  }
  for (const s of twins) await endSlot(s);
  if (browser) forgetLast(localStorage, slot);
  newSlot();
  window.location.replace(next);
}

// Signs another slot's sign-in out; the tabs using it hear it on their own channel and start over.
async function endSlot(s: string) {
  const other = createClient(url!, key!, { auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, storageKey: keyOf(s) } });
  try { await other.auth.signOut({ scope: 'local' }); } catch { /* forgotten here below anyway */ }
  if (inUse(localStorage, s)) localStorage.removeItem(keyOf(s));
}

// A staff phone's old session that Saakh no longer accepts: end it here, staying on this page and slot.
export async function dropDeadSession() {
  leaving = true;
  try { await supabase.auth.signOut({ scope: 'local' }); } finally { leaving = false; }
}

// Another tab ended this account, or Supabase did: move to a slot of our own and start clean.
export function startOver() {
  newSlot();
  window.location.reload();
}

// A signed-out tab keeps nothing of the last person: their search text goes too (a shared shop phone).
function newSlot() {
  if (!browser) return;
  sessionStorage.clear();
  sessionStorage.setItem(TAB, freshSlot());
}

// A lost or stolen phone: every other phone and computer signed in to this account is signed out, this one stays.
// The sign-in here must still exist: for an ended one Supabase answers "done" without signing anyone out. Then
// supabase-js signs this tab out too, which takes it to the sign-in page.
export async function signOutOthers() {
  const { error: gone } = await supabase.auth.getUser();
  if (gone) throw gone;
  const { error } = await supabase.auth.signOut({ scope: 'others' });
  if (error) throw error;
}

// Every call goes through a database function; errors come back as "saakh:<code>".
// A removed staff member's next call says "not a member": the session re-checks and sends them to sign in.
// Bad mobile data: a call that gets no answer gives up, so a button never stays on "Checking…". A look-up (it
// changes nothing) waits 12 seconds and is tried once more; anything that changes something waits 25 and is never
// sent twice by itself, so a lock can't be made twice.
const LOOKUPS = new Set(['me', 'get_public_settings', 'search_people', 'open_person', 'my_locks', 'my_unlocks', 'list_staff',
  'my_staff_request', 'current_staff_code', 'admin_dashboard', 'admin_health', 'admin_list_firms', 'admin_find_people',
  'admin_get_settings', 'admin_list_users', 'admin_activity', 'admin_problems', 'admin_log_entries']);
const noAnswer = (e: unknown) => /TimeoutError|AbortError|timed out|aborted/i.test(String((e as { message?: string })?.message ?? e));

async function once<T>(fn: string, args: Record<string, unknown> | undefined, ms: number): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args).abortSignal(AbortSignal.timeout(ms));
  if (error) throw error;
  return data as T;
}

export async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const lookup = LOOKUPS.has(fn);
  try {
    try { return await once<T>(fn, args, lookup ? 12_000 : 25_000); }
    catch (e) { if (lookup && noAnswer(e)) return await once<T>(fn, args, 12_000); throw e; }
  } catch (e) {
    // Removed from the lathi, or the lathi was paused while open: read me() again, so the right screen shows.
    if (/saakh:(not_member|signed_out|subscription_ended|firm_inactive)/.test(String((e as { message?: string })?.message))) window.dispatchEvent(new Event('saakh:not-member'));
    throw e;
  }
}
