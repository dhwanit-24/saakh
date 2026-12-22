// Rules for the admin screens, kept apart from the screens so they can be tested.
import { todayIST } from './dates';
import { normPhone } from './phone';

// ---- All lathis
export type Shown = 'waiting' | 'active' | 'payment_due' | 'unpaid' | 'ended' | 'rejected';

// What the admin needs to see: an active lathi within 15 days of its date is "Payment due", past it "Plan ended".
export function shownStatus(f: { status: string; paid_until: string | null }, today = todayIST()): Shown {
  if ((f.status === 'active' || f.status === 'payment_due') && f.paid_until) {
    if (f.paid_until < today) return 'ended';
    const days = (Date.parse(f.paid_until) - Date.parse(today)) / 86_400_000;
    if (days <= 15 || f.status === 'payment_due') return 'payment_due';
    return 'active';
  }
  return (f.status === 'removed' ? 'rejected' : f.status) as Shown;
}

// ---- Activity log
export type AdminEvent = { at: string; action: string; person: string | null; firm: string | null; who: string | null; reason: string | null };
const REASON: Record<string, string> = { paid_settled: 'paid back', added_by_mistake: 'added by mistake', other: 'other' };
const ADMIN_WORDS: Record<string, string> = {
  firm_active: 'Lathi made active', firm_payment_due: 'Lathi marked payment due', firm_unpaid: 'Lathi suspended',
  firm_rejected: 'Lathi rejected', firm_removed: 'Lathi removed', person_corrected: 'Record corrected', person_hidden: 'Record put on hold',
  person_unhidden: 'Hold ended', lock_hidden: 'Lock removed by Saakh', lock_unhidden: 'Lock restored', person_erased: 'Record erased',
  setting_changed: 'Setting changed', user_removed: 'Staff access removed', sessions_ended: 'Signed out everywhere',
};

// "Locked Rahul Mane", "Unlocked Rahul Mane · paid back", "Lathi suspended · no payment".
export function eventWords(e: AdminEvent): string {
  if (e.action === 'locked') return `Locked ${e.person}`;
  if (e.action === 'unlocked') return `Unlocked ${e.person}${e.reason ? ` · ${REASON[e.reason] ?? e.reason}` : ''}`;
  return `${ADMIN_WORDS[e.action] ?? e.action}${e.reason ? ` · ${e.reason}` : ''}`;
}

// ---- Settings
export type Key = 'typed_search_limit_per_hour' | 'page_open_limit_per_hour' | 'lock_limit_per_hour' | 'membership_price_inr' | 'payment_whatsapp' | 'payment_message' | 'help_whatsapp' | 'help_hours';
export const NUMBERS: Key[] = ['typed_search_limit_per_hour', 'page_open_limit_per_hour', 'lock_limit_per_hour', 'membership_price_inr'];
export const GROUPS: { id: string; name: string; keys: Key[] }[] = [
  { id: 'limits', name: 'Limits', keys: ['typed_search_limit_per_hour', 'page_open_limit_per_hour', 'lock_limit_per_hour'] },
  { id: 'payment', name: 'Payment', keys: ['membership_price_inr', 'payment_whatsapp', 'payment_message'] },
  { id: 'help', name: 'Help', keys: ['help_whatsapp', 'help_hours'] },
];

// The same rules the database checks, said plainly next to the field.
export function checkSetting(key: Key, value: string): string | undefined {
  const v = value.trim();
  if (NUMBERS.includes(key)) return /^[1-9][0-9]{0,8}$/.test(v.replace(/,/g, '')) ? undefined : 'Enter a whole number above 0.';
  if (key === 'payment_whatsapp') return /^[6-9][0-9]{9}$/.test(normPhone(v)) ? undefined : 'Enter a 10-digit mobile number.';
  if (key === 'help_whatsapp') return !v || /^[6-9][0-9]{9}$/.test(normPhone(v)) ? undefined : 'Enter a 10-digit mobile number, or leave it empty.';
  return v.length > 500 ? 'Keep it under 500 letters.' : undefined;
}
export const toJson = (key: Key, value: string) => NUMBERS.includes(key) ? Number(value.replace(/,/g, '').trim())
  : key.endsWith('whatsapp') ? normPhone(value) : value.trim();
