import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation, useMatch, useNavigate, useOutletContext, useParams } from 'react-router';
import { useSession } from '../lib/session';
import { call } from '../lib/supabase';
import { explain } from '../lib/errors';
import { cleanName, showPhone, validName } from '../lib/phone';
import { showDate } from '../lib/dates';
import { waLink } from '../lib/whatsapp';
import { daysSince, historyRows, lockedLabel, verdictOf, type OtherLock, type PersonRecord } from '../lib/record';
import { removePhoto, setPhoto, shrinkToJpeg } from '../lib/photo';
import { Icon } from '../ui/Icon';
import { cameFromApp, OwnerFrame, Role, TopBar, useWide } from '../ui/Frames';
import { Dialog, Toast } from '../ui/Dialog';
import { Field, focusFirstError } from '../ui/Field';
import { Avatar, PhotoField } from '../ui/Avatar';

// ------------------------------------------------------------------ loading a record
// Each open counts toward the 100-an-hour limit, so a record is loaded once and its pop-ups open over it.
export function useRecord(id: string | undefined) {
  const [rec, setRec] = useState<PersonRecord | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const load = useCallback(async () => {
    if (!id) return;
    try { setRec(await call<PersonRecord>('open_person', { p_person_id: id })); setError(null); }
    catch (e) {
      const msg = String((e as { message?: string })?.message ?? '');
      setError({ code: /page_limit/.test(msg) ? 'limit' : /not_found/.test(msg) ? 'missing' : 'other', message: explain(e).message });
    }
  }, [id]);
  useEffect(() => { setRec(null); load(); }, [load]);
  return { rec, error, reload: load };
}

export function RecordTrouble({ error }: { error: { code: string; message: string } }) {
  if (error.code === 'limit') return <div className="verdict warn" role="status"><p className="big" style={{ fontSize: 20 }}><Icon name="clock" />Hourly limit reached</p><p>{error.message}</p></div>;
  if (error.code === 'missing') return <div className="empty"><p><b>This record isn't on Saakh any more</b></p></div>;
  return <div className="empty"><Icon name="alert" size={24} /><p><b>Couldn't load this record</b></p><p className="sub">{error.message}</p></div>;
}

// ------------------------------------------------------------------ the parts of a record
const Kv = ({ rec }: { rec: PersonRecord }) => {
  const p = rec.person;
  const v = (x: string | null | undefined) => (x ? x : <span className="dim">—</span>);
  return (
    <dl className="kv" aria-label="Details">
      <div><dt>Aadhaar, last 4</dt><dd>{v(p.aadhaar_last4)}</dd></div>
      <div><dt>GST</dt><dd>{v(p.gst)}</dd></div>
      <div><dt>Bank account</dt><dd>{v(p.bank_last4 && `•••• ${p.bank_last4}`)}</dd></div>
      <div><dt>Site</dt><dd>{v(p.site_location)}</dd></div>
      <div><dt>Added by</dt><dd>{v(p.added_by)}</dd></div>
    </dl>
  );
};

const VERDICT_LINE = { locked: 'Call them before you give material.', paid: 'No lathi has them locked now.', none: 'No lathi on Saakh has locked them.' };

function Verdict({ rec }: { rec: PersonRecord }) {
  const v = verdictOf(rec.lock_count, rec.history);
  return (
    <section className={`verdict ${v.kind}`} aria-label="Status">
      <p className="big">{v.kind === 'locked' && <Icon name="lock" />}{v.kind === 'paid' && <Icon name="check" />}{v.label}</p>
      <p>{VERDICT_LINE[v.kind]}</p>
    </section>
  );
}

const LathiCard = ({ l, onOpen }: { l: OtherLock; onOpen: (id: string) => void }) => (
  <button type="button" className="row" onClick={() => onOpen(l.firm_id)}>
    <span className="grow"><span className="name">{l.firm}</span><span className="line2 num">Locked {showDate(l.locked_at)} · {daysSince(l.locked_at)}</span></span>
    <Icon name="chev" />
  </button>
);

function LockedBy({ rec, onOpen, onAll }: { rec: PersonRecord; onOpen: (id: string) => void; onAll: () => void }) {
  const open = rec.other_locks;
  if (!open.length) return null;
  return (
    <section aria-labelledby="lb-h"><div className="section-h"><h2 id="lb-h">Locked by</h2></div>
      <div className="list">
        {open.slice(0, 3).map(l => <LathiCard key={l.firm_id} l={l} onOpen={onOpen} />)}
        {open.length > 3 && <button type="button" className="row" onClick={onAll}><span className="grow"><span className="name" style={{ color: 'var(--accent)' }}>View all {open.length} {rec.my_lock ? 'other ' : ''}lathis</span></span><Icon name="chev" /></button>}
      </div></section>
  );
}

const MyLock = ({ rec }: { rec: PersonRecord }) => rec.my_lock && (
  <section aria-labelledby="mine-h"><div className="section-h"><h2 id="mine-h">Your lock</h2>
    <span className="meta num">{showDate(rec.my_lock.locked_at)} · {daysSince(rec.my_lock.locked_at)}</span></div>
    <div className="panel pad"><p className="note">{rec.my_lock.note ? `“${rec.my_lock.note}”` : <span className="dim">No note</span>}</p></div></section>
);

export function HistoryList({ rows, withLathi, title = 'History', id = 'hist-h' }: { rows: PersonRecord['history']; withLathi: boolean; title?: string; id?: string }) {
  if (!rows.length) return null;
  return (
    <section aria-labelledby={id}><div className="section-h"><h2 id={id} style={withLathi ? undefined : { fontSize: 16 }}>{title}</h2></div>
      <div className="list">{historyRows(rows, withLathi).map((r, i) => (
        <div className="row ev" key={i}><span className="grow"><span className="name">{r.title}</span>
          {r.sub && <span className="line2 num">{r.sub}</span>}{r.note && <span className="line2 wrap">“{r.note}”</span>}</span>
          {r.kind === 'locked'
            ? <span className="tag locked"><Icon name="lock" size={14} />Locked</span>
            : <span className="tag paid"><Icon name="unlock" size={14} />Unlocked</span>}
        </div>))}</div></section>
  );
}

const Head = ({ rec, big }: { rec: PersonRecord; big?: boolean }) => (
  <div className="hrow"><Avatar path={rec.person.photo_path} name={rec.person.name} size="lg" />
    <div className="grow" style={{ minWidth: 0 }}>{big
      ? <h1 className="pc-title" style={{ fontSize: 24 }}>{rec.person.name}</h1>
      : <h1 className="title">{rec.person.name}</h1>}<p className="sub num">{showPhone(rec.person.phone)}</p></div></div>
);

const OnHold = ({ rec }: { rec: PersonRecord }) => rec.on_hold && (
  <div className="notice"><Icon name="pause" size={16} /><div><b>Saakh is checking this record</b>Other lathis can't see it for now.</div></div>
);

// The whole record in the owner's order: who, details, the answer, Locked by, your lock, history.
export function RecordBody({ rec, wide, onLathi, onAll, actions }: {
  rec: PersonRecord; wide: boolean; onLathi: (id: string) => void; onAll: () => void; actions?: ReactNode;
}) {
  const mine = rec.my_lock; // your own note is shown once, under Your lock
  const hist = mine ? rec.history.map(h => (h.event === 'locked' && h.at === mine.locked_at ? { ...h, note: null } : h)) : rec.history;
  if (wide) {
    return (
      <section className="stack g24" aria-label={rec.person.name}>
        <OnHold rec={rec} />
        <div className="hrow wrap" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}><Head rec={rec} big />{actions && <div className="hrow">{actions}</div>}</div>
        <div className="cols-2">
          <div className="stack g24"><Kv rec={rec} /></div>
          <div className="stack g24"><Verdict rec={rec} /><MyLock rec={rec} /><LockedBy rec={rec} onOpen={onLathi} onAll={onAll} /><HistoryList rows={hist} withLathi /></div>
        </div>
      </section>
    );
  }
  return (
    <>
      <OnHold rec={rec} />
      <Head rec={rec} />
      <Kv rec={rec} />
      <Verdict rec={rec} />
      <MyLock rec={rec} />
      <LockedBy rec={rec} onOpen={onLathi} onAll={onAll} />
      <HistoryList rows={hist} withLathi />
    </>
  );
}

// ------------------------------------------------------------------ pop-ups over a record
export function LathiPage({ rec, firmId, onClose }: { rec: PersonRecord; firmId: string; onClose: () => void }) {
  const l = rec.other_locks.find(x => x.firm_id === firmId);
  if (!l) return <Dialog title="No lock now" onClose={onClose}><p className="lead">This lathi has no lock on {rec.person.name} now.</p>
    <button type="button" className="btn text" onClick={onClose}>Close</button></Dialog>;
  const rows = rec.history.filter(h => h.firm_id === firmId)
    .map(h => (h.event === 'locked' && h.at === l.locked_at ? { ...h, note: null } : h));  // their note is shown above
  const wa = waLink(l.phone, `Hi, about ${rec.person.name} (${showPhone(rec.person.phone)}) on Saakh.`);
  return (
    <Dialog title={l.firm} onClose={onClose}>
      <p className="sub" style={{ marginTop: -8 }}>{l.owner_name} · {l.location}</p>
      <div className="hrow"><a className="btn primary" style={{ flex: 1 }} href={`tel:${l.phone.startsWith('+') ? l.phone : `+91${l.phone}`}`}><Icon name="phone" />Call</a>
        {wa && <a className="btn secondary" style={{ flex: 1 }} href={wa} target="_blank" rel="noreferrer"><Icon name="whatsapp" />WhatsApp</a>}</div>
      <section aria-labelledby="tn-h"><div className="section-h"><h2 id="tn-h" style={{ fontSize: 16 }}>Their note</h2>
        <span className="meta num">{showDate(l.locked_at)} · {daysSince(l.locked_at)}</span></div>
        <div className="panel pad"><p className="note">{l.note ? `“${l.note}”` : <span className="dim">No note</span>}</p></div></section>
      <HistoryList rows={rows} withLathi={false} title={`${l.firm} and ${rec.person.name.split(' ')[0]}`} id="lh-h" />
      <button type="button" className="btn text" onClick={onClose}>Close</button>
    </Dialog>
  );
}

export function LockedByAll({ rec, onOpen, onClose }: { rec: PersonRecord; onOpen: (id: string) => void; onClose: () => void }) {
  return (
    <Dialog title={rec.my_lock ? `Locked by ${rec.other_locks.length} other lathis` : lockedLabel(rec.other_locks.length)} onClose={onClose}>
      <div className="list">{rec.other_locks.map(l => <LathiCard key={l.firm_id} l={l} onOpen={onOpen} />)}</div>
      <button type="button" className="btn text" onClick={onClose}>Close</button>
    </Dialog>
  );
}

export function LockThis({ rec, onClose, onDone, startNote = '' }: { rec: PersonRecord; onClose: () => void; onDone: () => void; startNote?: string }) {
  const [note, setNote] = useState(startNote);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(''); // the server's answer, not about the note
  const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (note.length > 300) return setError('Keep the note under 300 letters.');
    setBusy(true); setFailed('');
    try {
      await call('lock_person', { p_phone: rec.person.phone, p_name: rec.person.name, p_note: note.trim() || null, p_person_id: rec.person.id });
      onDone();
    } catch (err) { setFailed(explain(err).message); setBusy(false); }
  };
  return (
    <Dialog title={`Lock ${rec.person.name}?`} onClose={onClose}>
      <form className="stack g16" onSubmit={go} noValidate>
        <Field label="Note for other lathis" area max={300} value={note} onChange={v => { setNote(v); setError(''); }}
          placeholder="What happened, e.g. took 120 props, stopped answering calls" error={error} />
        {failed && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{failed}</span></p>}
        <button className="btn primary block" disabled={busy}><Icon name="lock" />{busy ? 'Locking…' : 'Lock'}</button>
        <button type="button" className="btn text" onClick={onClose}>Cancel</button>
      </form>
    </Dialog>
  );
}

const WHY = [
  ['paid_settled', 'Paid back', ''],
  ['added_by_mistake', 'Added by mistake', 'Removed from history too.'],
  ['other', 'Other', ''],
] as const;
type Why = typeof WHY[number][0];

// Design 20: only your own lock, with a reason (Paid back is the usual one) and an optional note.
export function UnlockThis({ rec, onClose, onDone }: { rec: PersonRecord; onClose: () => void; onDone: () => void }) {
  const [why, setWhy] = useState<Why>('paid_settled');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (note.length > 300) return setError('Keep the note under 300 letters.');
    setBusy(true); setFailed('');
    try { await call('unlock_person', { p_person_id: rec.person.id, p_reason: why, p_note: note.trim() || null }); onDone(); }
    catch (err) { setFailed(explain(err).message); setBusy(false); }
  };
  return (
    <Dialog title={`Unlock ${rec.person.name}?`} onClose={onClose}>
      <form className="stack g16" onSubmit={go} noValidate>
        <fieldset className="radio-list"><legend className="sr">Why</legend>
          {WHY.map(([v, label, sub]) => (
            <label key={v}><input type="radio" className="sr" name="why" value={v} checked={why === v} onChange={() => setWhy(v)} />
              <span className="dot" aria-hidden="true" /><span><b>{label}</b>{sub && <span className="sub">{sub}</span>}</span></label>
          ))}
        </fieldset>
        <Field label="Note" area max={300} value={note} onChange={v => { setNote(v); setError(''); }} placeholder="e.g. paid ₹27,000 in full" error={error} />
        {failed && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{failed}</span></p>}
        <button className="btn primary block" disabled={busy}><Icon name="unlock" />{busy ? 'Unlocking…' : 'Unlock'}</button>
        <button type="button" className="btn text" onClick={onClose}>Cancel</button>
      </form>
    </Dialog>
  );
}

// The record beside a list on a PC (Check, Locked), with its pop-ups opened in place.
export function RecordPanel({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const { me } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const { rec, error, reload } = useRecord(id);
  const [pop, setPop] = useState<{ kind: 'lathi'; firm: string } | { kind: 'all' } | { kind: 'lock' } | { kind: 'unlock' } | null>(null);
  const [toast, setToast] = useState('');
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);
  if (error) return <RecordTrouble error={error} />;
  if (!rec) return <p className="sub">Loading…</p>;
  const owner = me?.kind === 'master';
  const finish = (msg: string) => { setPop(null); reload(); onChanged?.(); setToast(msg); };
  return (
    <>
      <RecordBody rec={rec} wide onLathi={f => setPop({ kind: 'lathi', firm: f })} onAll={() => setPop({ kind: 'all' })}
        actions={<>{owner && rec.can_edit && <button className="btn text small" onClick={() => navigate(`/person/${id}/edit`, { state: { from: location.pathname + location.search } })}><Icon name="pencil" size={16} />Edit</button>}
          {owner && rec.my_lock && <button className="btn secondary" onClick={() => setPop({ kind: 'unlock' })}><Icon name="unlock" />Unlock</button>}
          {owner && !rec.my_lock && !rec.on_hold && <button className="btn primary" onClick={() => setPop({ kind: 'lock' })}><Icon name="lock" />Lock this person</button>}</>} />
      {pop?.kind === 'lathi' && <LathiPage rec={rec} firmId={pop.firm} onClose={() => setPop(null)} />}
      {pop?.kind === 'all' && <LockedByAll rec={rec} onClose={() => setPop(null)} onOpen={f => setPop({ kind: 'lathi', firm: f })} />}
      {pop?.kind === 'lock' && <LockThis rec={rec} onClose={() => setPop(null)} onDone={() => finish('Locked. Other lathis now see your lock.')} />}
      {pop?.kind === 'unlock' && <UnlockThis rec={rec} onClose={() => setPop(null)} onDone={() => finish('Unlocked')} />}
      {toast && <Toast><Icon name="check" size={16} />{toast}</Toast>}
    </>
  );
}

// ------------------------------------------------------------------ /person/:id and the pop-ups as addresses
type Ctx = { rec: PersonRecord; reload: () => Promise<void>; back: string; close: () => void; done: (toast: string) => void };

export function PersonLayout() {
  const { id } = useParams();
  const { me } = useSession();
  const wide = useWide();
  const navigate = useNavigate();
  const location = useLocation();
  const editing = useMatch('/person/:id/edit');
  const { rec, error, reload } = useRecord(id);
  const [toast, setToast] = useState('');
  const owner = me?.kind === 'master';
  const back = (location.state as { from?: string } | null)?.from ?? '/check';
  useEffect(() => {
    const msg = (location.state as { toast?: string } | null)?.toast;
    if (msg) { setToast(msg); navigate('.', { replace: true, state: { from: back } }); }
  }, [location.state, navigate, back]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);

  const base = `/person/${id}`;
  // A pop-up or the edit form opened from this record steps back to it, so the phone's back gesture doesn't reopen it;
  // one opened fresh (a pasted address) is replaced by the record.
  const over = Boolean((location.state as { over?: boolean } | null)?.over);
  const close = () => (over ? navigate(-1) : navigate(base, { replace: true, state: { from: back } }));
  const done = (msg: string) => { reload(); setToast(msg); close(); };
  if (editing && rec) return <Outlet context={{ rec, reload, back, close, done } satisfies Ctx} />; // until then, the record frame shows Loading… or the problem

  const carried = (location.state as { note?: string } | null)?.note; // typed in Lock a new person, kept for Lock this person
  const go = (to: string) => navigate(`${base}${to}`, { state: { from: back, over: true, note: carried } });
  const canLock = owner && rec && !rec.my_lock && !rec.on_hold;
  const canUnlock = owner && rec?.my_lock;
  const editLink = owner && rec?.can_edit ? <Link className="btn text small" to={`${base}/edit`} state={{ from: back, over: true }}><Icon name="pencil" size={16} />Edit</Link> : null;
  const lockBtn = canLock ? <button className={`btn primary${wide ? '' : ' block'}`} onClick={() => go('/lock')}><Icon name="lock" />Lock this person</button>
    : canUnlock ? <button className={`btn secondary${wide ? '' : ' block'}`} onClick={() => go('/unlock')}><Icon name="unlock" />Unlock</button> : null;
  const body = error ? <RecordTrouble error={error} /> : rec
    ? <RecordBody rec={rec} wide={wide} onLathi={f => go(`/lathi/${f}`)} onAll={() => go('/locked-by')}
        actions={wide ? <>{editLink}{lockBtn}</> : undefined} />
    : <p className="sub">Loading…</p>;
  const overlay = rec ? <Outlet context={{ rec, reload, back, close, done } satisfies Ctx} /> : null;
  const toastEl = toast ? <Toast><Icon name="check" size={16} />{toast}</Toast> : null;

  if (wide) return <OwnerFrame phoneTop={null}><div className="panel pc-record">{body}</div>{overlay}{toastEl}</OwnerFrame>;
  return (
    <OwnerFrame phoneTop={<header className="topbar back"><button type="button" className="iconbtn" aria-label="Back" onClick={() => (cameFromApp() ? navigate(-1) : navigate(back, { replace: true }))}><Icon name="back" /></button>
      <span className="h">Customer record</span><div className="end">{rec || error ? (editLink ?? <Role />) : null}</div></header>}
      dock={lockBtn ?? undefined}>
      {body}{overlay}{toastEl}
    </OwnerFrame>
  );
}

const useCtx = () => useOutletContext<Ctx>();

export function LathiRoute() {
  const { rec, close } = useCtx();
  const { firmId } = useParams();
  return <LathiPage rec={rec} firmId={firmId!} onClose={close} />;
}

export function LockedByRoute() {
  const { rec, back, close } = useCtx();
  const navigate = useNavigate();
  const location = useLocation();
  // Up to 3 lathis are all on the record already; this list is only for more
  if (rec.other_locks.length <= 3) return <Navigate to={`/person/${rec.person.id}`} replace state={{ from: back }} />;
  return <LockedByAll rec={rec} onClose={close} onOpen={f => navigate(`/person/${rec.person.id}/lathi/${f}`, { replace: true, state: location.state })} />;
}

export function LockRoute() {
  const { rec, close, done } = useCtx();
  const { me } = useSession();
  const location = useLocation();
  if (me?.kind !== 'master' || rec.my_lock) return <Navigate to={`/person/${rec.person.id}`} replace />;
  const startNote = (location.state as { note?: string } | null)?.note ?? '';
  return <LockThis rec={rec} startNote={startNote} onClose={close} onDone={() => done('Locked. Other lathis now see your lock.')} />;
}

export function UnlockRoute() {
  const { rec, close, done } = useCtx();
  const { me } = useSession();
  if (me?.kind !== 'master' || !rec.my_lock) return <Navigate to={`/person/${rec.person.id}`} replace />;
  return <UnlockThis rec={rec} onClose={close} onDone={() => done('Unlocked')} />;
}

// ------------------------------------------------------------------ Edit customer (design 18)
export function EditPersonRoute() {
  const { rec, done, close } = useCtx();
  const { me } = useSession();
  const wide = useWide();
  const p = rec.person;
  const [name, setName] = useState(p.name);
  const [a4, setA4] = useState(p.aadhaar_last4 ?? '');
  const [gst, setGst] = useState(p.gst ?? '');
  // Saakh keeps only the bank's last 4 digits, so the field starts empty: empty keeps it, a new number replaces it.
  const [bank, setBank] = useState('');
  const [removeBank, setRemoveBank] = useState(false);
  const [site, setSite] = useState(p.site_location ?? '');
  const [picked, setPicked] = useState<Blob | null>(null);
  const [removed, setRemoved] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  if (me?.kind !== 'master' || !rec.can_edit) return <Navigate to={`/person/${p.id}`} replace />;
  const clear = (k: string, set: (v: string) => void) => (v: string) => { set(v); setErrors(x => ({ ...x, [k]: undefined, form: undefined })); };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!validName(name)) found.name = "Enter the customer's full name.";
    if (a4 && !/^[0-9]{4}$/.test(a4.replace(/\s/g, ''))) found.aadhaar4 = 'Only the last 4 digits of Aadhaar.';
    if (gst && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gst.replace(/\s/g, '').toUpperCase())) found.gst = 'Enter the full 15-character GST number.';
    if (bank && !/^[0-9]{9,18}$/.test(bank.replace(/[\s-]/g, ''))) found.bank = 'A bank account number is 9 to 18 digits.';
    if (site && (site.trim().length < 2 || site.trim().length > 200)) found.site = 'Write the site in 2 to 200 letters.';
    setErrors(found);
    if (Object.keys(found).length) { focusFirstError(); return; }
    setBusy(true);
    try {
      await call('update_person', { p_person_id: p.id, p_name: cleanName(name), p_gst: gst || null, p_aadhaar_last4: a4 || null,
        p_bank_account: bank.replace(/[\s-]/g, '') || null, p_site_location: site.trim() || null,
        p_remove_bank: removeBank && !bank.trim() });
      if (picked) await setPhoto(p.id, await shrinkToJpeg(picked), p.photo_path);
      else if (removed && p.photo_path) await removePhoto(p.id);
      done('Saved');
    } catch (err) {
      const x = explain(err);
      setErrors(x.field ? { [x.field === 'phone' ? 'form' : x.field]: x.field === 'phone' ? 'That GST or bank account belongs to someone else on Saakh.' : x.message } : { form: x.message });
      setBusy(false);
    }
  };

  const toRecord = close;
  const who = <>
    <Field label="Full name" value={name} onChange={clear('name', setName)} error={errors.name} autoComplete="off" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
    <Field label="Mobile number" value={showPhone(p.phone)} onChange={() => {}} readOnly />
    <PhotoField currentPath={p.photo_path} picked={picked} removed={removed}
      onPick={f => { setPicked(f); setRemoved(false); }} onRemove={() => { setPicked(null); setRemoved(true); }} /></>;
  const ids = <>
    <Field label="Aadhaar, last 4 digits" value={a4} onChange={clear('aadhaar4', setA4)} error={errors.aadhaar4} kind="aadhaar4" placeholder="4821" autoComplete="off" />
    <Field label="GST number" value={gst} onChange={clear('gst', setGst)} error={errors.gst} kind="gst" placeholder="e.g. 27ABCPM4821K1ZQ" autoComplete="off" />
    <Field label="Bank account number" value={bank} onChange={clear('bank', setBank)} error={errors.bank} kind="bank" autoComplete="off"
      placeholder={p.bank_last4 && !removeBank ? `•••• ${p.bank_last4}` : '9 to 18 digits'} />
    {p.bank_last4 && !bank.trim() && <button type="button" className="btn text small" style={{ alignSelf: 'flex-start', marginLeft: -12 }}
      onClick={() => setRemoveBank(r => !r)}>{removeBank ? 'Keep the bank account' : 'Remove the bank account'}</button>}
    <Field label="Site location" value={site} onChange={clear('site', setSite)} error={errors.site} maxLength={200} placeholder="e.g. Hinjewadi Phase 2, Pune" autoComplete="off" autoCapitalize="words" spellCheck={false} autoCorrect="off" /></>;
  const formError = errors.form && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{errors.form}</span></p>;

  if (wide) {
    return (
      <form onSubmit={save} noValidate>
        <OwnerFrame phoneTop={null}>
          <div className="title-row"><h1 className="pc-title">Edit customer</h1></div>
          <div className="panel" style={{ padding: 24 }}>
            <div className="cols-2"><div className="fieldset">{who}</div><div className="fieldset">{ids}</div></div>
            <div className="hrow" style={{ justifyContent: 'flex-end', marginTop: 24, paddingTop: 24, borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}>
              {formError}<button type="button" className="btn text" onClick={toRecord}>Cancel</button>
              <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></div>
          </div>
        </OwnerFrame>
      </form>
    );
  }
  return (
    <form onSubmit={save} noValidate>
      <OwnerFrame tabs={false} phoneTop={<TopBar title="Edit customer" back={toRecord} />}
        dock={<>{formError}<button className="btn primary block" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></>}>
        <div className="fieldset">{who}{ids}</div>
      </OwnerFrame>
    </form>
  );
}
