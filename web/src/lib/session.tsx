import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { call, configured, dropDeadSession, isLeaving, leaveTab, markLast, startOver, supabase } from './supabase';
import type { Me } from './route';
import { explain, type Explained } from './errors';

export type Settings = {
  terms_version?: number;
  membership_price_inr?: number;
  payment_whatsapp?: string;
  payment_message?: string;
  support_contacts?: unknown[];
  help_whatsapp?: string;
  help_hours?: string;
};

type Session = {
  ready: boolean;
  signedIn: boolean;
  device: boolean;          // a staff phone's no-password session (the PIN path)
  email: string | null;
  me: Me;
  settings: Settings;
  error: Explained | null;
  refresh: () => Promise<void>;
  signInWithGoogle: (pickAccount?: boolean) => Promise<void>;
  signInAsDevice: (captchaToken?: string) => Promise<void>;
  // Signs this tab out (other tabs keep their accounts, unless everyTab) and opens `next`, the sign-in page by default.
  signOut: (next?: string, everyTab?: boolean) => Promise<void>;
  // Throws away a dead staff-phone session in this tab without leaving the page, so a new one can start.
  dropSession: () => Promise<void>;
};

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [device, setDevice] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [me, setMe] = useState<Me>(null);
  const [settings, setSettings] = useState<Settings>({});
  const [error, setError] = useState<Explained | null>(null);
  const userId = useRef<string | null>(null);
  const known = useRef(false); // me() has been read once; a later failed re-check keeps what we know

  // Reads who this is (me()) after every sign-in change. A failed read is shown, never guessed.
  const load = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    let user = data.session?.user ?? null;
    try {
      let who = user ? await call<Me>('me') : null;
      // No Saakh account: check the sign-in itself still exists. A removed staff member, or a phone replaced by a
      // newer one, holds a session for a deleted account; that leftover is signed out (only on a clear "gone"
      // answer from Supabase, never on a network error).
      if (user && !who) {
        const { error: gone } = await supabase.auth.getUser();
        if (gone && [401, 403, 404].includes(gone.status ?? 0)) {
          await supabase.auth.signOut({ scope: 'local' });
          user = null; who = null;
        }
      }
      setMe(who);
      setError(null);
      known.current = true;
    } catch (e) {
      // A failed first read is shown; a failed re-check (say, offline for a moment) keeps the screen as it is.
      if (known.current) return;
      setError(explain(e));
    }
    userId.current = user?.id ?? null;
    setSignedIn(Boolean(user));
    setDevice(Boolean(user?.is_anonymous));
    setEmail(user?.email ?? null);
    setReady(true);
  }, []);

  useEffect(() => {
    if (!configured) { setReady(true); return; }
    call<Settings>('get_public_settings').then(setSettings).catch(() => setSettings({}));
    load();
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      // This tab's account ended without this tab signing out (another tab ended it, or Supabase did):
      // start clean on a slot of its own, so signing in here can't change any other tab.
      if (event === 'SIGNED_OUT' && !isLeaving()) { startOver(); return; }
      if (event === 'SIGNED_IN') markLast(); // a new tab continues the account used last
      // Token refreshes keep the same person; only a real change re-reads me().
      // INITIAL_SESSION is the load() above.
      if (event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED' || (event === 'SIGNED_IN' && s?.user.id === userId.current)) return;
      // supabase-js asks that no other auth call runs inside this callback, hence the timeout.
      setTimeout(load, 0);
    });
    const recheck = () => setTimeout(load, 0);
    window.addEventListener('saakh:not-member', recheck);
    window.addEventListener('online', recheck); // back online: read again (clears "Couldn't reach Saakh")
    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener('saakh:not-member', recheck); window.removeEventListener('online', recheck);
    };
  }, [load]);

  const signInWithGoogle = useCallback(async (pickAccount = false) => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        queryParams: pickAccount ? { prompt: 'select_account' } : undefined,
      },
    });
    if (error) throw error;
  }, []);

  // The PIN path: Supabase gives this phone a session without any password; the PIN and the owner's
  // approval then decide whether it becomes staff. The bot-check token is spent by this one call.
  const signInAsDevice = useCallback(async (captchaToken?: string) => {
    const { error } = await supabase.auth.signInAnonymously({ options: { captchaToken } });
    if (error) throw error;
  }, []);

  const signOut = useCallback((next?: string, everyTab?: boolean) => leaveTab(next, everyTab), []);

  const dropSession = useCallback(async () => {
    await dropDeadSession();
    userId.current = null;
  }, []);

  const value = useMemo(() => ({ ready, signedIn, device, email, me, settings, error, refresh: load, signInWithGoogle, signInAsDevice, signOut, dropSession }),
    [ready, signedIn, device, email, me, settings, error, load, signInWithGoogle, signInAsDevice, signOut, dropSession]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession needs SessionProvider');
  return s;
}
