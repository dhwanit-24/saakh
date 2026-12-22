import { describe, expect, it } from 'vitest';
import { LAST, TAB, forgetLast, keyOf, lockOf, pickSlot, tidy } from './tabs';

// A browser storage kept in memory.
function store(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init));
  return new Proxy({
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  } as Storage, { ownKeys: () => [...m.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
}

describe('each tab keeps its own sign-in', () => {
  it('a new tab continues the account used last', () => {
    const local = store({ [LAST]: 'aaa', [keyOf('aaa')]: '{"session":1}' });
    expect(pickSlot(local, store())).toBe('aaa');
  });

  it('a refresh keeps the tab on its own account, even when another account was used last', () => {
    const local = store({ [LAST]: 'bbb', [keyOf('aaa')]: 'x', [keyOf('bbb')]: 'y' });
    expect(pickSlot(local, store({ [TAB]: 'aaa' }))).toBe('aaa');
  });

  it('coming back from Google keeps the slot that started the sign-in', () => {
    const local = store({ [`${keyOf('ccc')}-code-verifier`]: 'v' });
    expect(pickSlot(local, store({ [TAB]: 'ccc' }))).toBe('ccc');
  });

  it('a signed-out tab gets a slot of its own, so signing in there changes no other tab', () => {
    const local = store({ [LAST]: 'aaa', [keyOf('aaa')]: 'x' });
    const slot = pickSlot(local, store({ [TAB]: 'old' })); // its old slot is empty
    expect(slot).not.toBe('old');
    expect(slot).not.toBe('aaa');
  });

  it('a new tab starts signed out when the last account has signed out', () => {
    const slot = pickSlot(store({ [LAST]: 'aaa' }), store());
    expect(slot).not.toBe('aaa');
  });

  it('signed out in one tab while another still uses the account: a new tab starts signed out', () => {
    const local = store({ [LAST]: 'aaa', [keyOf('aaa')]: 'still used by the other tab' });
    forgetLast(local, 'aaa');
    expect(local.getItem(keyOf('aaa'))).not.toBeNull(); // the other tab keeps its sign-in
    expect(pickSlot(local, store())).not.toBe('aaa');
  });

  it('signing out never forgets another account that was used last', () => {
    const local = store({ [LAST]: 'bbb', [keyOf('bbb')]: 'x' });
    forgetLast(local, 'aaa');
    expect(pickSlot(local, store())).toBe('bbb');
  });

  it('a session saved before tabs had slots is kept', () => {
    const local = store({ 'sb-abc-auth-token': 'old-session' });
    const slot = pickSlot(local, store());
    expect(local.getItem(keyOf(slot))).toBe('old-session');
    expect(local.getItem('sb-abc-auth-token')).toBeNull();
  });

  it('forgets sessions of tabs closed a month ago, never one in use or the last one', () => {
    const day = 24 * 60 * 60 * 1000, now = 100 * day;
    const local = store({
      [keyOf('gone')]: 'x', 'saakh-seen-gone': String(now - 40 * day),
      [keyOf('open')]: 'x', 'saakh-seen-open': String(now - 40 * day),
      [keyOf('last')]: 'x', 'saakh-seen-last': String(now - 40 * day),
      [keyOf('recent')]: 'x', 'saakh-seen-recent': String(now - 5 * day), // a sleeping tab woken days later
    });
    tidy(local, new Set([lockOf('open')]), ['last'], now);
    expect(local.getItem(keyOf('gone'))).toBeNull();
    expect(local.getItem(keyOf('open'))).toBe('x');
    expect(local.getItem(keyOf('last'))).toBe('x');
    expect(local.getItem(keyOf('recent'))).toBe('x');
  });
});
