import { useCallback, useEffect, useState } from 'react';
import { call } from './supabase';
import { explain } from './errors';

// One staff member as list_staff() returns them. kind: google (joined with a code) or pin (mobile + PIN).
// state: active, new (no phone approved yet), waiting (a phone asks to sign in), locked (after wrong PINs).
export type Staff = {
  kind: 'google' | 'pin';
  user_id: string | null;
  pin_id: number | null;
  name: string;
  phone: string;
  state: 'active' | 'new' | 'waiting' | 'locked';
  request_id?: number | null;
  requested_at?: string | null;
  number?: number | null;   // the 2-digit number the waiting phone shows
  moves?: boolean;          // approving moves them off the phone they use now
  joined_at: string;
};

export const STAFF_MAX = 5;

// The owner's staff list, re-read every 10 seconds (so a phone asking to sign in shows up) and on coming back.
export function useStaff(enabled: boolean) {
  const [list, setList] = useState<Staff[] | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { setList(await call<Staff[]>('list_staff')); setError(''); }
    catch (e) { setError(explain(e).message); }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    reload();
    const t = setInterval(reload, 10_000);
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
  }, [enabled, reload]);
  return { list, error, reload };
}
