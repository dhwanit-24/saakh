// The same rules as the database (private.norm_phone, private.valid_phone, private.valid_name),
// so a form can show the error before sending. The database still checks everything.

export function normPhone(input: string): string {
  let d = input.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}

export const validPhone = (input: string) => /^[6-9][0-9]{9}$/.test(normPhone(input));

export const showPhone = (digits: string) => (digits.length === 10 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits);

export const cleanName = (input: string) => input.replace(/\s+/g, ' ').trim();

export const validName = (input: string) => {
  const n = cleanName(input).length;
  return n >= 2 && n <= 100;
};
