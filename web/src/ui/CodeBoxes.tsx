import { useRef } from 'react';
import { putDigits } from '../lib/code';

// Six boxes for a join code or a PIN (design 4). Typing moves to the next box, Backspace to the previous one,
// and pasting "482 917" anywhere fills the boxes from there.
// firstId: the first box's id, so the visible label above can point at it (a tap on it starts typing).
export function CodeBoxes({ label, value, onChange, bad, describedBy, firstId }: {
  label: string; value: string[]; onChange: (v: string[]) => void; bad?: boolean; describedBy?: string; firstId?: string;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const put = (at: number, typed: string) => {
    const digits = typed.replace(/\D/g, '');
    if (!digits) return;
    onChange(putDigits(value, at, digits));
    refs.current[Math.min(at + digits.length, value.length - 1)]?.focus();
  };
  return (
    <div className={`code${bad ? ' bad' : ''}`} role="group" aria-label={label} aria-describedby={describedBy}>
      {value.map((d, i) => (
        <input key={i} id={i === 0 ? firstId : undefined} ref={el => { refs.current[i] = el; }} aria-label={`Digit ${i + 1}`} inputMode="numeric"
          autoComplete="off" value={d} aria-invalid={bad || undefined}
          onChange={e => {
            const v = e.target.value;
            if (!v) { const next = [...value]; next[i] = ''; onChange(next); return; }
            put(i, d && v.length > 1 ? v.replace(d, '') : v);  // a box that had a digit: keep only the new one
          }}
          onKeyDown={e => { if (e.key === 'Backspace' && !value[i] && i > 0) refs.current[i - 1]?.focus(); }}
          onPaste={e => { e.preventDefault(); put(i, e.clipboardData.getData('text')); }}
          onFocus={e => e.target.select()} />
      ))}
    </div>
  );
}

export const emptyCode = () => ['', '', '', '', '', ''];
