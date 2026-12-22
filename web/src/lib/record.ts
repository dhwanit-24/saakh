import { normPhone } from './phone';
import { showDate, todayIST } from './dates';

// What open_person() and search_people() return.
export type HistoryRow = {
  event: 'locked' | 'unlocked';
  reason: 'paid_settled' | 'added_by_mistake' | 'other' | null;
  note: string | null;
  at: string;
  firm_id: string;
  firm: string;
  location: string;
};
export type OtherLock = { firm_id: string; firm: string; owner_name: string; location: string; phone: string; note: string | null; locked_at: string };
export type PersonRecord = {
  person: {
    id: string; name: string; phone: string; gst: string | null; aadhaar_last4: string | null;
    bank_last4: string | null; site_location: string | null; photo_path: string | null; added_by: string | null;
  };
  can_edit: boolean;
  can_add_photo: boolean;
  on_hold: boolean;
  lock_count: number;
  my_lock: { note: string | null; locked_at: string } | null;
  other_locks: OtherLock[];
  history: HistoryRow[];
};
export type Summary = {
  id: string; name: string; phone: string; gst: string | null; aadhaar_last4: string | null; photo_path: string | null;
  lock_count: number; settled: boolean; locked_by_me: boolean; locked_by: { firm: string; location: string }[];
};

export type Verdict = { kind: 'locked' | 'paid' | 'none'; label: string };

export const lockedLabel = (n: number) => `Locked by ${n} ${n === 1 ? 'lathi' : 'lathis'}`;

// The answer: locked now, paid back (no lock now, and a lock was unlocked as paid), or no locks.
export function verdictOf(lockCount: number, history: HistoryRow[]): Verdict {
  if (lockCount > 0) return { kind: 'locked', label: lockedLabel(lockCount) };
  if (history.some(h => h.event === 'unlocked' && h.reason === 'paid_settled')) return { kind: 'paid', label: 'Paid back' };
  return { kind: 'none', label: 'No locks' };
}

export const tagOf = (s: { lock_count: number; settled: boolean }): Verdict =>
  s.lock_count > 0 ? { kind: 'locked', label: lockedLabel(s.lock_count) }
    : s.settled ? { kind: 'paid', label: 'Paid back' } : { kind: 'none', label: 'No locks' };

const REASON: Record<string, string> = { paid_settled: 'paid back', added_by_mistake: 'added by mistake', other: 'other' };

// Owner's rule: the lathi's name, then the date (and the unlock reason), then a Locked or Unlocked tag.
// On a lathi's own page the lathi is known, so the date leads.
export function historyRows(rows: HistoryRow[], withLathi: boolean, today = todayIST()) {
  return rows.map(r => {
    const date = showDate(r.at, today);
    const why = r.event === 'unlocked' && r.reason ? REASON[r.reason] : '';
    return withLathi
      ? { title: r.firm, sub: [date, why].filter(Boolean).join(' · '), note: r.note, kind: r.event }
      : { title: date, sub: why ? why[0].toUpperCase() + why.slice(1) : '', note: r.note, kind: r.event };
  });
}

// "66 days" since a lock, counted in India-time days.
export function daysSince(iso: string, today = todayIST()): string {
  const from = Date.parse(`${todayIST(new Date(iso))}T00:00:00Z`);
  const to = Date.parse(`${today}T00:00:00Z`);
  const n = Math.round((to - from) / 86_400_000);
  return n <= 0 ? 'today' : n === 1 ? '1 day' : `${n} days`;
}

// The Locked tab's search: part of a name, or digits of the mobile.
export function matchesLock<T extends { name: string; phone: string }>(rows: T[], q: string): T[] {
  const text = q.trim().toLowerCase();
  if (!text) return rows;
  const compact = text.replace(/[\s+()-]/g, ''); // a mobile as Contacts or WhatsApp copy it: +91 98888 65061, 98888-65061, 098888…
  const digits = /^\d+$/.test(compact) ? normPhone(compact) : '';
  return rows.filter(r => r.name.toLowerCase().includes(text) || (digits.length > 0 && r.phone.includes(digits)));
}
