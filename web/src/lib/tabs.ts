// Each browser tab keeps its own sign-in, like Gmail or a bank site.
// Sessions live in localStorage, each under a "slot"; the slot a tab uses is in sessionStorage, which the browser
// keeps through a refresh and the Google round trip, separately for every tab.
// - A new tab (a pasted link, the home-screen icon) continues the account that signed in last.
// - Signing out leaves that account only in this tab; the session itself ends only when no other open tab uses it.
//   New tabs then start signed out (a shared shop phone): the account is no longer the one "used last" until
//   someone uses it again in a tab that still has it. "Sign out of all tabs" ends it in every tab.
// - A signed-out tab always moves to a slot of its own, so signing in there never changes another tab.

export const TAB = 'saakh-tab';
export const LAST = 'saakh-last';
export const keyOf = (slot: string) => `saakh-auth-${slot}`;
export const lockOf = (slot: string) => `saakh-tab-${slot}`;
export const seenOf = (slot: string) => `saakh-seen-${slot}`;
// A slot no open tab holds and not seen for this long counts as closed. Long, because a browser can put a
// background tab to sleep (its lock goes) and wake it days later with its slot still in place.
const FORGET_AFTER = 30 * 24 * 60 * 60 * 1000;

export const freshSlot = () => Math.random().toString(36).slice(2, 10);

// A slot is in use while it holds a session, or a Google sign-in that is on its way back.
export const inUse = (local: Storage, slot: string | null) =>
  !!slot && (local.getItem(keyOf(slot)) !== null || local.getItem(`${keyOf(slot)}-code-verifier`) !== null);

// The slot this tab uses from now on.
export function pickSlot(local: Storage, session: Storage, now = Date.now()): string {
  // Sessions saved before tabs had slots (one shared key) become the "last" slot once, so nobody is signed out.
  if (local.getItem(LAST) === null) {
    const old = Object.keys(local).find(k => /^sb-.+-auth-token$/.test(k));
    if (old) { const s = freshSlot(); local.setItem(keyOf(s), local.getItem(old)!); local.removeItem(old); local.setItem(LAST, s); }
  }
  const own = session.getItem(TAB);
  const last = local.getItem(LAST);
  const slot = inUse(local, own) ? own! : !own && inUse(local, last) ? last! : freshSlot();
  session.setItem(TAB, slot);
  local.setItem(seenOf(slot), String(now));
  return slot;
}

// This tab's account signs out here: a new tab or the home-screen icon must not continue it.
export function forgetLast(local: Storage, slot: string) {
  if (local.getItem(LAST) === slot) local.removeItem(LAST);
}

// Sessions of tabs closed a month ago are forgotten here (the "last" one is kept for the next new tab).
// Each open tab stamps its slot whenever it is shown (see supabase.ts), so a tab in use is never forgotten.
export function tidy(local: Storage, held: Set<string>, keep: string[], now = Date.now()) {
  for (const k of Object.keys(local)) {
    const s = /^saakh-auth-([a-z0-9]+)$/.exec(k)?.[1];
    if (!s || keep.includes(s) || held.has(lockOf(s))) continue;
    if (now - Number(local.getItem(seenOf(s)) ?? 0) > FORGET_AFTER) { local.removeItem(k); local.removeItem(seenOf(s)); }
  }
}
