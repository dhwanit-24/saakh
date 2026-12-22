import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { keyFor, useSearchKey } from '../lib/searchkey';
import { useSession } from '../lib/session';
import { call } from '../lib/supabase';
import { explain } from '../lib/errors';
import { showPhone } from '../lib/phone';
import { kindOf } from '../lib/query';
import { tagOf, type Summary } from '../lib/record';
import { Icon } from '../ui/Icon';
import { OwnerFrame, Role, TopBar, useWide } from '../ui/Frames';
import { Avatar } from '../ui/Avatar';
import { RecordPanel } from './Person';

// Each search counts toward the lathi's hourly limit, so a search runs on Search or Enter only, and the last results are
// kept for a few minutes so coming back from a record doesn't search again.
const recent = new Map<string, { at: number; rows: Summary[] }>();
type Outcome = { rows: Summary[] } | { limit: string } | { error: string };

// key: a new one for every press of Search, so the same text can be searched again (a recent success comes from memory)
function useSearch(q: string, key: string) {
  const [out, setOut] = useState<Outcome | null>(null);
  useEffect(() => {
    if (!q || ['incomplete', 'empty'].includes(kindOf(q))) { setOut(null); return; }
    const hit = recent.get(q);
    if (hit && Date.now() - hit.at < 5 * 60_000) { setOut({ rows: hit.rows }); return; }
    let gone = false;
    setOut(null);
    call<Summary[]>('search_people', { p_query: q })
      .then(rows => { recent.set(q, { at: Date.now(), rows }); if (!gone) setOut({ rows }); })
      .catch(e => { if (gone) return; const x = explain(e); setOut(/search_limit/.test(String(e?.message)) ? { limit: x.message } : { error: x.message }); });
    return () => { gone = true; };
  }, [q, key]);
  return out;
}

export const TagFor = ({ s }: { s: { lock_count: number; settled: boolean } }) => {
  const t = tagOf(s);
  if (t.kind === 'locked') return <span className="tag locked"><Icon name="lock" size={14} />{t.label}</span>;
  if (t.kind === 'paid') return <span className="tag paid"><Icon name="check" size={14} />{t.label}</span>;
  return <span className="tag none">{t.label}</span>;
};

function SearchBox({ q, onSearch, error }: { q: string; onSearch: (q: string) => void; error: string }) {
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  const wide = useWide(); // a phone shows the shorter hint, the same as Home's, so it fits without "…"
  return (
    <form className="stack" role="search" onSubmit={(e: FormEvent) => { e.preventDefault(); onSearch(text.trim()); }}>
      <div className="search"><label className={`input${error ? ' bad' : ''}`}><Icon name="search" />
        <input maxLength={100} aria-label="Phone, name, GST, bank or Aadhaar last 4" value={text} onChange={e => setText(e.target.value)}
          autoComplete="off" spellCheck={false} autoCorrect="off"
          placeholder={wide ? 'Phone, name, GST, bank or Aadhaar last 4' : 'Phone, name, GST or Aadhaar last 4'} enterKeyHint="search" aria-invalid={error ? true : undefined} aria-describedby={error ? 'q-e' : undefined} /></label>
        <button className="btn primary">Search</button></div>
      {error && <p className="err" id="q-e" role="alert"><Icon name="alert" size={16} />{error}</p>}
    </form>
  );
}

function Results({ q, qkey, out, owner, selected, onPick }: { q: string; qkey: string; out: Outcome | null; owner: boolean; selected?: string; onPick?: (id: string) => void }) {
  if (!q) return null;
  if (!out) return <p className="sub">Searching…</p>;
  if ('limit' in out) return <div className="verdict warn"><p className="big" style={{ fontSize: 20 }}><Icon name="clock" />Hourly limit reached</p><p>{out.limit}</p></div>;
  if ('error' in out) return <div className="empty"><Icon name="alert" size={24} /><p><b>Couldn't search</b></p><p className="sub">{out.error}</p></div>;
  const lockNew = `/lock-new?s=${qkey}`;
  if (!out.rows.length) {
    return (
      <>
        <section className="verdict none" aria-label="Result"><p className="big">No locks for <span className="num">{q}</span></p>
          <p>No lathi on Saakh has locked this. That is not a guarantee: see their Aadhaar card and visit the site before you give material.</p></section>
        {owner && <section className="stack g12" aria-labelledby="owe-h"><h2 id="owe-h" style={{ fontSize: 18, fontWeight: 600 }}>They owe your lathi?</h2>
          <Link className="btn primary block" to={lockNew}><Icon name="lock" />Lock a new person</Link></section>}
      </>
    );
  }
  return (
    <>
      <section aria-labelledby="res-h"><div className="section-h"><h2 id="res-h">{out.rows.length === 1 ? '1 person found' : `${out.rows.length} people found`}</h2><span className="meta">for “{q}”</span></div>
        <div className="list">{out.rows.map(s => {
          const inner = <><Avatar path={s.photo_path} name={s.name} /><span className="grow"><span className="name">{s.name}</span><span className="line2 num">{showPhone(s.phone)}</span></span><TagFor s={s} /></>;
          return onPick
            ? <button type="button" key={s.id} className="row" aria-current={selected === s.id ? 'true' : undefined} onClick={() => onPick(s.id)}>{inner}</button>
            : <Link key={s.id} className="row" to={`/person/${s.id}`} state={{ from: `/check?s=${qkey}` }}>{inner}</Link>;
        })}</div></section>
      {owner && <p className="help">Not here? <Link to={lockNew} style={{ color: 'var(--accent)', fontWeight: 600 }}>Lock a new person</Link></p>}
    </>
  );
}

const SHORT = 'Type the full mobile number, bank account or Aadhaar last 4, or at least 3 letters of a name.';

export function Check() {
  const { me } = useSession();
  const wide = useWide();
  const { q, key, params, setParams } = useSearchKey();
  const picked = params.get('person') ?? '';
  const out = useSearch(q, key);
  const [error, setError] = useState('');
  const owner = me?.kind === 'master';
  // A too-short search sent from Home (or a pasted address) gets the same message as one typed here
  const early = q && kindOf(q) === 'incomplete' ? SHORT : '';
  const shown = early ? '' : q;

  const search = (text: string) => {
    const k = kindOf(text);
    if (k === 'empty') return setError('Type a phone, name, GST, bank or Aadhaar last 4.');
    if (k === 'incomplete') return setError(SHORT);
    setError('');
    if (!wide) (document.activeElement as HTMLElement | null)?.blur(); // the phone's keyboard steps aside for the results
    setParams({ s: keyFor(text) }, { replace: text === q }); // the same search again doesn't add a Back step
  };
  // Read out once a search has answered (the results themselves aren't announced)
  const said = !shown || !out ? '' : 'rows' in out ? (out.rows.length ? `${out.rows.length} found` : 'Search done: no locks') : 'limit' in out ? 'Hourly limit reached' : "Couldn't search";
  const status = <p className="sr" role="status">{said}</p>;

  // PC: the first result is shown beside the list until another is picked.
  const rows = out && 'rows' in out ? out.rows : [];
  const selected = picked || rows[0]?.id || '';

  if (wide) {
    return (
      <OwnerFrame phoneTop={null}>
        <div className="split">
          <aside className="stack g16" aria-label="Search">
            <h1 className="pc-title">Check a customer</h1>
            <SearchBox q={q} onSearch={search} error={error || early} />
            <Results q={shown} qkey={key} out={out} owner={owner} selected={selected} onPick={id => setParams({ s: key, person: id })} />{status}
          </aside>
          {selected ? <div className="panel pc-record"><RecordPanel key={selected} id={selected} /></div> : <div />}
        </div>
      </OwnerFrame>
    );
  }
  return (
    <OwnerFrame phoneTop={<TopBar title="Check a customer" end={<Role />} />}>
      <SearchBox q={q} onSearch={search} error={error || early} />
      <Results q={shown} qkey={key} out={out} owner={owner} />{status}
    </OwnerFrame>
  );
}
