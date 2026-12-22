import { cleanName, normPhone } from './phone';

// What a typed search is, read the same way as the database's search_people: a mobile, a bank account
// (9 to 18 digits that aren't a mobile), Aadhaar last 4, a GST number, or a name (3 or more letters).
// Anything shorter is "incomplete" and isn't searched (it would only waste the hourly searches).
export type Kind = 'phone' | 'bank' | 'aadhaar4' | 'gst' | 'name' | 'incomplete' | 'empty';

const GST = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const compact = (q: string) => q.trim().replace(/[\s+()-]/g, '');

export function kindOf(q: string): Kind {
  const t = q.trim();
  if (!t) return 'empty';
  const d = compact(t);
  if (/^[0-9]{4}$/.test(d)) return 'aadhaar4';
  if (/^[0-9]+$/.test(d)) {
    if (/^[6-9][0-9]{9}$/.test(normPhone(d))) return 'phone';
    if (/^[0-9]{9,18}$/.test(d)) return 'bank';
    return 'incomplete';
  }
  if (GST.test(d.toUpperCase())) return 'gst';
  if (t.replace(/[^\p{L}]/gu, '').length >= 3) return 'name';
  return 'incomplete';
}

export type Prefill = { name?: string; phone?: string; gst?: string; aadhaar4?: string; bank?: string };

// After "No locks", what was typed goes into the matching field of "Lock a new person".
export function prefill(q: string): Prefill {
  const d = compact(q);
  switch (kindOf(q)) {
    case 'phone': return { phone: normPhone(d) };
    case 'bank': return { bank: d };
    case 'aadhaar4': return { aadhaar4: d };
    case 'gst': return { gst: d.toUpperCase() };
    case 'name': return { name: cleanName(q) };
    default: return {};
  }
}
