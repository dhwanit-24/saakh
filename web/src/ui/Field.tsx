import { useId, type InputHTMLAttributes } from 'react';
import { Icon } from './Icon';
import { cleanAs, countText, type Kind } from '../lib/fields';

type Props = {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;          // shown only after the form was sent with this field wrong
  pre?: string;            // e.g. +91
  area?: boolean;
  max?: number;            // a long text: stops there and shows "12 / 300" under it
  kind?: Kind;             // mobile, GST, bank or Aadhaar last 4: only that format can be typed, with a counter under it
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>;

// A field: its label, the control, and a red message only after sending (owner's rule: no help text).
// Every field has a limit: `max` for long texts, the format for a `kind`, else maxLength (100 unless given).
export function Field({ label, value, onChange, error, pre, area, max, kind, ...rest }: Props) {
  const id = useId();
  const errId = `${id}-e`;
  const aria = error ? { 'aria-invalid': true as const, 'aria-describedby': errId } : {};
  const count = kind ? countText(kind, value) : max ? `${value.length} / ${max}` : null;
  // A pasted "+91 98765 43210" is longer than 10 characters, so number kinds are capped by cleanAs, not maxLength.
  const typing = kind
    ? { inputMode: kind === 'gst' ? 'text' as const : 'numeric' as const, autoCapitalize: kind === 'gst' ? 'characters' : undefined, spellCheck: false }
    : { maxLength: rest.maxLength ?? max ?? 100 };
  return (
    <div className="field">
      <label className="lb" htmlFor={id}>{label}</label>
      {area ? (
        <span className={`input area${error ? ' bad' : ''}`}>
          <textarea id={id} rows={3} value={value} maxLength={max ?? 300} placeholder={rest.placeholder} onChange={e => onChange(e.target.value)} {...aria} />
        </span>
      ) : (
        // A tap on the +91 or the box's padding still puts the cursor in the field
        <span className={`input${error ? ' bad' : ''}${rest.readOnly ? ' readonly' : ''}`}
          onClick={e => { if (e.target !== e.currentTarget.lastElementChild) (e.currentTarget.lastElementChild as HTMLInputElement | null)?.focus(); }}>
          {pre && <span className="pre">{pre}</span>}
          <input id={id} value={value} onChange={e => onChange(kind ? cleanAs(kind, e.target.value, value) : e.target.value)} {...aria} {...rest} {...typing} />
        </span>
      )}
      {(error || (count && !rest.readOnly)) && <div className="field-foot">
        {error && <p className="err" id={errId}><Icon name="alert" size={16} />{error}</p>}
        {count && !rest.readOnly && <p className="count" aria-hidden="true">{count}</p>}
      </div>}
    </div>
  );
}

// After a form is sent with mistakes: the first wrong field takes focus, in the middle of the screen
// (clear of the top bar and the button bar), so the phone's keyboard opens right there.
export const focusFirstError = () => requestAnimationFrame(() => {
  const el = document.querySelector<HTMLElement>('[aria-invalid="true"]');
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: 'center' });
});
