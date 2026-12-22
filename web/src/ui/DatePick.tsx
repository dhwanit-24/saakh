import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from './Icon';
import { addYears, showDate, todayIST } from '../lib/dates';

const WEEK = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const ym = (y: number, m: number) => iso(y, m, 1).slice(0, 7);
// A plain calendar date moved by some days (UTC, so no time-zone shifts).
function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
// The same day a month on or back (31 Jan -> 28 Feb).
function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m - 1 + n, Math.min(d, last)));
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

const Back = ({ label, off, go }: { label: string; off: boolean; go: () => void }) => (
  <button type="button" className="iconbtn" aria-label={label} disabled={off} onClick={go}>
    <span style={{ display: 'inline-flex', transform: 'scaleX(-1)' }}><Icon name="chev" /></span></button>
);
const Next = ({ label, off, go }: { label: string; off: boolean; go: () => void }) => (
  <button type="button" className="iconbtn" aria-label={label} disabled={off} onClick={go}><Icon name="chev" /></button>
);

type Step = 'year' | 'month' | 'day';

// "Paid until" without typing, in Saakh's own look: "+1 year" adds a year to the date shown (each press), and the
// calendar asks for the year first, then the month, then the day. At most 10 years ahead, as the database allows.
export function DatePick({ label, value, onChange, min, yearFrom, error }: {
  label: string; value: string; onChange: (v: string) => void; min: string; yearFrom: string; error?: string;
}) {
  const id = useId();
  const today = todayIST();
  const max = addDays(today, 3650);
  const [step, setStep] = useState<Step | null>(null); // null: closed
  const [view, setView] = useState((value || min).slice(0, 7)); // the year and month shown, YYYY-MM
  const [focus, setFocus] = useState<string | null>(null); // a day moved to with the arrow keys
  const grid = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [y, m] = view.split('-').map(Number);
  const [minY, maxY] = [Number(min.slice(0, 4)), Number(max.slice(0, 4))];
  const plusYear = addYears(value || yearFrom, 1);

  // Each new step puts focus on the chosen (or first allowed) choice; arrow keys move it between days.
  useEffect(() => {
    const g = grid.current;
    if (!step || !g) return;
    const at = focus && step === 'day' ? g.querySelector<HTMLButtonElement>(`[data-date="${focus}"]`) : null;
    (at ?? g.querySelector<HTMLButtonElement>('[aria-pressed="true"]:not(:disabled)') ?? g.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus();
  }, [step, focus]);

  // After picking, focus goes back to the date button (the calendar closes), never to the page behind the dialog.
  const pick = (d: string) => { onChange(d); setView(d.slice(0, 7)); setStep(null); setFocus(null); toggle.current?.focus(); };
  const go = (to: string, s: Step) => { setView(to); setFocus(null); setStep(s); };

  // Days: arrow keys move a day or a week, Page Up/Down a month; Enter or Space picks (the button's own click).
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = (e.target as HTMLElement).dataset.date;
    const days = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const months = { PageUp: -1, PageDown: 1 }[e.key];
    if (!at || !(days || months)) return;
    e.preventDefault();
    let next = days ? addDays(at, days) : addMonths(at, months!);
    if (next < min) next = min;
    if (next > max) next = max;
    setView(next.slice(0, 7));
    setFocus(next);
  };

  let head; let body;
  if (step === 'year') {
    head = <span className="cal-title" aria-live="polite">{minY} – {maxY}</span>;
    body = (
      <div className="grid three" ref={grid}>
        {Array.from({ length: maxY - minY + 1 }, (_, i) => minY + i).map(Y => (
          <button key={Y} type="button" className="day cell" aria-pressed={value.startsWith(`${Y}-`)}
            onClick={() => go(ym(Y, m), 'month')}>{Y}</button>
        ))}
      </div>
    );
  } else if (step === 'month') {
    head = <>
      <Back label="Previous year" off={y <= minY} go={() => setView(ym(y - 1, m))} />
      <button type="button" className="cal-title" aria-live="polite" aria-label={`${y}, pick another year`} onClick={() => go(view, 'year')}>{y}</button>
      <Next label="Next year" off={y >= maxY} go={() => setView(ym(y + 1, m))} />
    </>;
    body = (
      <div className="grid three" ref={grid}>
        {MONTHS.map((name, i) => {
          const at = ym(y, i + 1);
          return (
            <button key={name} type="button" className="day cell" aria-label={`${name} ${y}`} aria-pressed={value.startsWith(at)}
              disabled={at < min.slice(0, 7) || at > max.slice(0, 7)} onClick={() => go(at, 'day')}>{name.slice(0, 3)}</button>
          );
        })}
      </div>
    );
  } else {
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    // The one day Tab reaches in this month: the focused one, else the chosen one, else the first allowed.
    const anchor = focus?.startsWith(view) ? focus : value.startsWith(view) ? value : min.startsWith(view) ? min : iso(y, m, 1);
    const month = (n: number) => { const t = new Date(Date.UTC(y, m - 1 + n, 1)); setView(ym(t.getUTCFullYear(), t.getUTCMonth() + 1)); };
    head = <>
      <Back label="Previous month" off={view <= min.slice(0, 7)} go={() => month(-1)} />
      <button type="button" className="cal-title" aria-live="polite" aria-label={`${MONTHS[m - 1]} ${y}, pick another month`} onClick={() => go(view, 'month')}>
        {MONTHS[m - 1]} {y}</button>
      <Next label="Next month" off={view >= max.slice(0, 7)} go={() => month(1)} />
    </>;
    body = (
      <div className="grid" ref={grid} onKeyDown={keys}>
        {WEEK.map(w => <span key={w} className="wd" aria-hidden="true">{w}</span>)}
        {Array.from({ length: first }, (_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: count }, (_, i) => {
          const d = iso(y, m, i + 1);
          return (
            <button key={d} type="button" data-date={d} className={`day${d === today ? ' today' : ''}`} disabled={d < min || d > max}
              aria-pressed={d === value} aria-label={`${i + 1} ${MONTHS[m - 1]} ${y}`}
              tabIndex={d === anchor ? 0 : -1} onClick={() => pick(d)}>{i + 1}</button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="field">
      <span className="lb" id={`${id}-l`}>{label}</span>
      <div className="datepick">
        <button ref={toggle} type="button" className={`input${error ? ' bad' : ''}`} aria-labelledby={`${id}-l ${id}-v`} aria-expanded={step !== null}
          onClick={() => { setView((value || min).slice(0, 7)); setFocus(null); setStep(s => (s ? null : 'year')); }}>
          <span id={`${id}-v`} className="num">{value ? showDate(value, today, true) : 'Pick a date'}</span><Icon name="calendar" size={16} />
        </button>
        <button type="button" className="btn secondary" disabled={plusYear > max}
          onClick={() => { onChange(plusYear); setView(plusYear.slice(0, 7)); }}>+1 year</button>
      </div>
      {step && (
        <div className="cal" role="group" aria-label={`Pick ${label.toLowerCase()}: ${step}`}>
          <div className="head">{head}</div>
          {body}
        </div>
      )}
      {error && <p className="err"><Icon name="alert" size={16} />{error}</p>}
    </div>
  );
}
