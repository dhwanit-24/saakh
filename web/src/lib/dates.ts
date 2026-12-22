// Dates in India time, like the database (private.today()), shown the way the designs show them.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const todayIST = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

// A plain calendar date (YYYY-MM-DD). 29 Feb moves to 28 Feb in a year without it.
export function addYears(iso: string, years: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return `${y + years}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// "19 Dec" this year, "31 Mar 2027" otherwise (or always with the year when asked).
// A timestamp is read as its India-time date.
export function showDate(value: string, today = todayIST(), withYear = false): string {
  const iso = value.length > 10 ? todayIST(new Date(value)) : value;
  const [y, m, d] = iso.split('-').map(Number);
  const sameYear = today.slice(0, 4) === String(y);
  return `${d} ${MONTHS[m - 1]}${withYear || !sameYear ? ` ${y}` : ''}`;
}
