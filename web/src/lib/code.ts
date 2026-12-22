// The 6 boxes of a join code or PIN: typing or pasting fills from the box it lands in, digits only.
export function putDigits(boxes: string[], at: number, typed: string): string[] {
  const digits = typed.replace(/\D/g, '');
  const next = [...boxes];
  for (let i = 0; i < digits.length && at + i < next.length; i++) next[at + i] = digits[i];
  return next;
}

export const showCode = (code: string) => (code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code);

// "9:42" left on a join code; never below zero.
export function countdown(msLeft: number): string {
  const s = Math.max(0, Math.floor(msLeft / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
