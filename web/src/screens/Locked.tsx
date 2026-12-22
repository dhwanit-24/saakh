import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { call } from '../lib/supabase';
import { useSession } from '../lib/session';
import { explain } from '../lib/errors';
import { showDate } from '../lib/dates';
import { daysSince, matchesLock } from '../lib/record';
import { Icon } from '../ui/Icon';
import { OwnerFrame, Role, TopBar, useWide } from '../ui/Frames';
import { Avatar } from '../ui/Avatar';
import { RecordPanel } from './Person';

type MyLock = { id: string; name: string; phone: string; photo_path: string | null; lock_count: number; locked_at: string; on_hold: boolean };
type MyUnlock = { id: string; name: string; phone: string; photo_path: string | null; unlocked_at: string; reason: string | null };
type Lists = { locked: MyLock[]; unlocked: MyUnlock[] };

// The last lists this tab loaded, so coming Back shows them at once (and keeps your place) while they reload.
let last: { who: string; lists: Lists } | null = null;

function useMyLocks(who: string) {
  const [lists, setLists] = useState<Lists | null>(() => (last?.who === who ? last.lists : null));
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const [locked, unlocked] = await Promise.all([call<MyLock[]>('my_locks'), call<MyUnlock[]>('my_unlocks')]);
      last = { who, lists: { locked, unlocked } };
      setLists(last.lists); setError('');
    } catch (e) { setError(explain(e).message); }
  }, [who]);
  useEffect(() => { load(); }, [load]);
  return { lists, error, reload: load };
}

type Row = { id: string; name: string; phone: string; photo_path: string | null; line: string; tag: 'locked' | 'hold' | 'paid' | 'unlocked' };
const lockedRow = (l: MyLock): Row => ({ ...l, line: `Locked ${showDate(l.locked_at)} · ${daysSince(l.locked_at)}`, tag: l.on_hold ? 'hold' : 'locked' });
const unlockedRow = (u: MyUnlock): Row => ({ ...u, line: `Unlocked ${showDate(u.unlocked_at)}`, tag: u.reason === 'paid_settled' ? 'paid' : 'unlocked' });

const TAG = {
  locked: <span className="tag locked"><Icon name="lock" size={14} />Locked</span>,
  hold: <span className="tag warn"><Icon name="pause" size={14} />On hold</span>,
  paid: <span className="tag paid"><Icon name="check" size={14} />Paid back</span>,
  unlocked: <span className="tag paid"><Icon name="unlock" size={14} />Unlocked</span>,
};

function Rows({ rows, selected, onPick, from }: { rows: Row[]; selected?: string; onPick?: (id: string) => void; from: string }) {
  return (
    <div className="list">{rows.map(r => {
      const inner = <><Avatar path={r.photo_path} name={r.name} /><span className="grow"><span className="name">{r.name}</span><span className="line2 num">{r.line}</span></span>{TAG[r.tag]}</>;
      return onPick
        ? <button type="button" key={r.id} className="row" aria-current={selected === r.id ? 'true' : undefined} onClick={() => onPick(r.id)}>{inner}</button>
        : <Link key={r.id} className="row" to={`/person/${r.id}`} state={{ from }}>{inner}</Link>;
    })}</div>
  );
}

const SEARCH = 'saakh-locked-q'; // this tab's search of its own locks, kept while you open a record and come back

// Locked tab (designs 23, 24; PC 39): your own locks, searched as you type, and the people you unlocked.
export function Locked() {
  const wide = useWide();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'unlocked' ? 'unlocked' : 'locked';
  const picked = params.get('person') ?? '';
  const { me } = useSession();
  const [q, setQ] = useState(() => { try { return sessionStorage.getItem(SEARCH) ?? ''; } catch { return ''; } });
  const type = (v: string) => { setQ(v); try { sessionStorage.setItem(SEARCH, v); } catch { /* blocked storage: kept only on screen */ } };
  const { lists, error, reload } = useMyLocks(me?.user_id ?? '');

  const locked = lists ? matchesLock(lists.locked, q).map(lockedRow) : [];
  const unlocked = lists ? matchesLock(lists.unlocked, q).map(unlockedRow) : [];
  const shown = view === 'locked' ? locked : unlocked;
  const from = `/locked${view === 'unlocked' ? '?view=unlocked' : ''}`;
  const pick = wide ? (id: string) => setParams(view === 'unlocked' ? { view, person: id } : { person: id }) : undefined;
  const selected = wide ? (picked || shown[0]?.id || '') : '';

  const nobody = lists && !lists.locked.length && !lists.unlocked.length;
  const content = error ? <div className="empty"><Icon name="alert" size={24} /><p><b>Couldn't load your locks</b></p><p className="sub">{error}</p>
      <button className="btn secondary" onClick={reload}><Icon name="refresh" size={16} />Try again</button></div>
    : !lists ? <p className="sub">Loading…</p>
    : nobody ? <div className="empty"><p><b>You haven't locked anyone yet.</b></p><Link className="btn secondary" to="/check"><Icon name="search" />Check a customer</Link></div>
    : (
      <>
        <form className="search" role="search" onSubmit={e => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); }}>
          <label className="input"><Icon name="search" /><input maxLength={100} type="search" aria-label="Search your locks" placeholder="Name or mobile" value={q} onChange={e => type(e.target.value)}
            enterKeyHint="search" autoComplete="off" spellCheck={false} autoCorrect="off" /></label>
        </form>
        <nav className="tabs" aria-label="Filter">
          <Link to="/locked" replace aria-current={view === 'locked' ? 'page' : undefined}>Locked<span className="n">{locked.length}</span></Link>
          <Link to="/locked?view=unlocked" replace aria-current={view === 'unlocked' ? 'page' : undefined}>Unlocked<span className="n">{unlocked.length}</span></Link>
        </nav>
        {shown.length ? <Rows rows={shown} selected={selected} onPick={pick} from={from} />
          : <p className="sub">{q ? `No one matches “${q}”.` : view === 'locked' ? 'No one is locked by your lathi now.' : 'You haven’t unlocked anyone yet.'}</p>}
        {view === 'locked' && !q && unlocked.length > 0 && !wide && (
          <section aria-labelledby="up-h"><div className="section-h"><h2 id="up-h">Recently unlocked</h2>
            {unlocked.length > 3 && <Link className="btn text small" to="/locked?view=unlocked" replace onClick={() => window.scrollTo({ top: 0, behavior: 'instant' })}>View all</Link>}</div>
            <Rows rows={unlocked.slice(0, 3)} from="/locked" /></section>
        )}
      </>
    );

  if (wide) {
    return (
      <OwnerFrame phoneTop={null}>
        <div className="split">
          <aside className="stack g16" aria-label="Your locks"><h1 className="pc-title">Locked</h1>{content}</aside>
          {selected ? <div className="panel pc-record"><RecordPanel key={selected} id={selected} onChanged={reload} /></div> : <div />}
        </div>
      </OwnerFrame>
    );
  }
  return <OwnerFrame phoneTop={<TopBar title="Locked" end={<Role />} />}>{content}</OwnerFrame>;
}
