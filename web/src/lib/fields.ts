import { normPhone } from './phone';

// What each kind of number field lets you type, in the same format the database checks on saving
// (private.valid_phone, valid_gst, valid_bank, valid_aadhaar4). Anything else is simply not taken.
export type Kind = 'phone' | 'gst' | 'bank' | 'aadhaar4';

export const LIMIT: Record<Kind, number> = { phone: 10, gst: 15, bank: 18, aadhaar4: 4 };

// GSTIN: 2-digit state code, the 10-character PAN (5 letters, 4 digits, 1 letter), the entity number (1-9 or a
// letter), "Z", then one check character.
const GST_AT = [/\d/, /\d/, /[A-Z]/, /[A-Z]/, /[A-Z]/, /[A-Z]/, /[A-Z]/, /\d/, /\d/, /\d/, /\d/, /[A-Z]/, /[1-9A-Z]/, /Z/, /[0-9A-Z]/];

export function cleanAs(kind: Kind, next: string, prev = ''): string {
  if (kind === 'gst') {
    const up = next.toUpperCase();
    // An edit in the middle (deleting or fixing one character) keeps the rest as it is; the form checks the
    // full pattern when sent. Typing at the end takes only what fits each place.
    if (!up.startsWith(prev)) return up.replace(/[^0-9A-Z]/g, '').slice(0, LIMIT.gst);
    let out = '';
    for (const c of up) if (out.length < LIMIT.gst && GST_AT[out.length].test(c)) out += c;
    return out;
  }
  let d = next.replace(/\D/g, '');
  if (kind === 'phone') {
    const before = prev.replace(/\D/g, '');
    // Indian mobiles start with 6, 7, 8 or 9: a leading 0 (or +, 00) is dropped, but only when starting afresh,
    // so deleting the first digit of a number never wipes the rest.
    if (!before) d = d.replace(/^[0-5]+/, '');
    // "+91 98765 43210" typed or pasted: once all 12 digits are there, the 91 goes. Until then the extra
    // digit stays visible (the form refuses 11 digits), so the number is never cut into a wrong one.
    if (d.length > 10 && d.startsWith('91')) return d.length >= 12 ? normPhone(d.slice(0, 12)) : d;
    // A pasted "098765 43210" keeps its 10 digits; typing just stops at 10.
    if (d.length > 10 && d.length - before.length > 1) d = normPhone(d);
  }
  return d.slice(0, LIMIT[kind]);
}

// The counter shown under the field while typing.
export const countText = (kind: Kind, value: string) =>
  kind === 'bank' ? `${value.length} ${value.length === 1 ? 'digit' : 'digits'}` : `${value.length} / ${LIMIT[kind]}`;
