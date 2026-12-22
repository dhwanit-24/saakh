import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { keyFor, useSearchKey } from '../../lib/searchkey';
import { call, supabase } from '../../lib/supabase';
import { explain } from '../../lib/errors';
import { cleanName, normPhone, showPhone, validName, validPhone } from '../../lib/phone';
import { showDate } from '../../lib/dates';
import { lockedLabel } from '../../lib/record';
import { Icon } from '../../ui/Icon';
import { cameFromApp, useWide } from '../../ui/Frames';
import { useNavigate } from 'react-router';
import { Dialog } from '../../ui/Dialog';
import { Field, focusFirstError } from '../../ui/Field';
import { Avatar } from '../../ui/Avatar';
import { AdminFrame, useToast } from './Admin';

type Lock = { firm_id: string; firm: string; is_locked: boolean; hidden: boolean; admin_hidden: boolean; note: string | null; locked_at: string };
type Found = {
  id: string; name: string; phone: string; gst: string | null; aadhaar_last4: string | null; bank_last4: string | null;
  site_location: string | null; photo_path: string | null; hidden: boolean; lock_count: number; locks: Lock[];
};

const state = (l: Lock) => l.admin_hidden ? <span className="tag warn"><Icon name="pause" size={14} />Removed by Saakh</span>
  : l.hidden ? <span className="tag none">Added by mistake</span>
  : l.is_locked ? <span className="tag locked"><Icon name="lock" size={14} />Locked</span>
  : <span className="tag paid"><Icon name="unlock" size={14} />Unlocked</span>;

const personTag = (p: Found) => p.hidden ? <span className="tag warn"><Icon name="pause" size={14} />On hold</span>
  : p.lock_count > 0 ? <span className="tag locked"><Icon name="lock" size={14} />{lockedLabel(p.lock_count)}</span>
  : <span className="tag none">No locks</span>;

type Doing = { kind: 'correct' | 'erase' | 'hold' } | { kind: 'lock'; lock: Lock } | null;

// Find a person, then correct, hold or erase the record, or remove a wrong lock (designs 42, 49).
export function Records() {
  const wide = useWide();
  const { q, key, params, setParams } = useSearchKey();
  const picked = params.get('person') ?? '';
  const [text, setText] = useState(q);
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState('');
  const [loadFailed, setLoadFailed] = useState('');
  const [doing, setDoing] = useState<Doing>(null);
  const toast = useToast();

  // A new search clears the old results (and shows Searching…); a reload after a change keeps them. Only the latest answer counts.
  const latest = useRef(0);
  const load = useCallback(async (fresh = false) => {
    const n = ++latest.current;
    setError(''); setLoadFailed('');
    if (!q) { setFound(null); return; }
    if (fresh) setFound(null);
    try { const r = await call<Found[]>('admin_find_people', { p_query: q }); if (n === latest.current) setFound(r); }
    catch (e) { if (n === latest.current) { setFound(null); setLoadFailed(explain(e).message); } }
  }, [q, key]); // eslint-disable-line react-hooks/exhaustive-deps -- key: each press of Search asks again
  useEffect(() => { load(true); }, [load]);
  const navigate = useNavigate();
  // From a picked record back to the results: a step back when the pick added one, so the phone's Back doesn't return to it
  const toResults = () => (picked && cameFromApp() ? navigate(-1) : setParams({ s: key }, { replace: true }));
  useEffect(() => setText(q), [q]);

  const person = found?.find(p => p.id === picked) ?? (wide || found?.length === 1 ? found?.[0] : undefined);
  const close = useCallback(() => setDoing(null), []);
  const done = (msg: string) => { setDoing(null); toast.show(msg); load(); };

  const search = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return setError('Type a mobile, name, GST or bank account.');
    if (!wide) (document.activeElement as HTMLElement | null)?.blur(); // the phone's keyboard steps aside for the results
    setParams({ s: keyFor(t) }, { replace: t === q }); // the same text again searches again, without an extra Back step
  };

  const results = !found ? (q && !loadFailed ? <p className="sub">Searching…</p> : null) : (found.length
    ? <div className="list">{found.map(p => (
        <button type="button" key={p.id} className="row" aria-current={person?.id === p.id ? 'true' : undefined} onClick={() => { setParams({ s: key, person: p.id }); if (!wide) window.scrollTo({ top: 0, behavior: 'instant' }); }}>
          <Avatar path={p.photo_path} name={p.name} /><span className="grow"><span className="name">{p.name}</span><span className="line2 num">{showPhone(p.phone)}</span></span>{personTag(p)}</button>))}
      </div>
    : <div className="empty"><p><b>No one found for “{q}”</b></p></div>);

  const panel = person && (
    <section className="panel stack g24" style={{ padding: wide ? 24 : 16 }} aria-label={person.name}>
      <div className="hrow wrap" style={{ justifyContent: 'space-between' }}>
        <div className="hrow"><Avatar path={person.photo_path} name={person.name} size="lg" />
          <div><h2 style={{ fontSize: 20, fontWeight: 600 }}>{person.name}</h2><p className="sub num">{showPhone(person.phone)}</p></div></div>
        {personTag(person)}</div>
      <dl className="kv">
        <div><dt>Aadhaar, last 4</dt><dd>{person.aadhaar_last4 ?? '—'}</dd></div><div><dt>GST</dt><dd>{person.gst ?? '—'}</dd></div>
        <div><dt>Bank account</dt><dd>{person.bank_last4 ? `•••• ${person.bank_last4}` : '—'}</dd></div><div><dt>Site</dt><dd>{person.site_location ?? '—'}</dd></div></dl>
      <section aria-labelledby="al-h"><div className="section-h"><h2 id="al-h">Locks</h2></div>
        {person.locks.length === 0 ? <p className="sub">No lathi has a lock on this person.</p> : wide ? (
          <table className="tbl"><thead><tr><th className="r">Locked</th><th>Lathi</th><th>Now</th><th>Note</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{person.locks.map(l => (
              <tr key={l.firm_id}><td className="r">{showDate(l.locked_at)}</td><td><b>{l.firm}</b></td><td>{state(l)}</td><td>{l.note ?? ''}</td>
                <td className="acts">{(l.is_locked || l.admin_hidden) && !l.hidden && <button className="btn text small" onClick={() => setDoing({ kind: 'lock', lock: l })}>{l.admin_hidden ? 'Restore lock' : 'Remove lock'}</button>}</td></tr>))}
            </tbody></table>
        ) : (
          <div className="list">{person.locks.map(l => (
            <div className="row ev" key={l.firm_id}><span className="grow"><span className="name">{l.firm}</span><span className="line2 num">Locked {showDate(l.locked_at)}</span>
              {l.note && <span className="line2 wrap">“{l.note}”</span>}
              {(l.is_locked || l.admin_hidden) && !l.hidden && <button className="btn text small" style={{ alignSelf: 'flex-start', marginLeft: -12 }} onClick={() => setDoing({ kind: 'lock', lock: l })}>{l.admin_hidden ? 'Restore lock' : 'Remove lock'}</button>}</span>
              {state(l)}</div>))}</div>
        )}</section>
      <div className={wide ? 'hrow wrap' : 'stack'}>
        <button className={`btn secondary${wide ? ' small' : ' block'}`} onClick={() => setDoing({ kind: 'correct' })}><Icon name="pencil" size={16} />Correct details</button>
        <button className={`btn secondary${wide ? ' small' : ' block'}`} onClick={() => setDoing({ kind: 'hold' })}><Icon name="pause" size={16} />{person.hidden ? 'End hold' : 'Hold'}</button>
        <button className={`btn danger${wide ? ' small' : ' block'}`} style={wide ? { marginLeft: 'auto' } : undefined} onClick={() => setDoing({ kind: 'erase' })}><Icon name="trash" size={16} />Erase record</button>
      </div>
    </section>
  );

  const form = (
    <form className="stack" role="search" onSubmit={search}>
      <div className="search"><label className={`input${error ? ' bad' : ''}`}><Icon name="search" />
        <input aria-label="Mobile, name, GST or bank account" maxLength={100} value={text} onChange={e => { setText(e.target.value); setError(''); }} placeholder="Mobile, name, GST or bank"
          type="search" enterKeyHint="search" autoComplete="off" spellCheck={false} autoCorrect="off" /></label>
        <button className="btn primary">Search</button></div>
      {error && <p className="err" role="alert"><Icon name="alert" size={16} />{error}</p>}
      {loadFailed && <p className="err" role="alert"><Icon name="alert" size={16} />{loadFailed}</p>}
    </form>
  );

  return (
    <AdminFrame title="Records" sub="Find a person, then correct, hold or erase the record, or remove a wrong lock.">
      {wide ? (
        <div className="split"><aside className="stack g16" aria-label="Search">{form}{results}</aside>{panel ?? <div />}</div>
      ) : (<>{form}{person && found && found.length > 1
          ? <button className="btn text small" style={{ alignSelf: 'flex-start', marginLeft: -12 }} onClick={toResults}><Icon name="back" size={16} />All results</button> : null}
        {person ? panel : results}</>)}
      {person && doing?.kind === 'correct' && <Correct p={person} onClose={close} onDone={() => done('Record corrected')} />}
      {person && doing?.kind === 'hold' && <Hold p={person} onClose={close} onDone={() => done(person.hidden ? 'Hold ended' : 'Record on hold')} />}
      {person && doing?.kind === 'erase' && <Erase p={person} onClose={close} onDone={() => { toResults(); done('Record erased'); }} />}
      {person && doing?.kind === 'lock' && <LockAction p={person} l={doing.lock} onClose={close} onDone={msg => done(msg)} />}
      {toast.el}
    </AdminFrame>
  );
}

export function Reasoned({ title, intro, button, danger, onClose, run }: {
  title: string; intro: string; button: string; danger?: boolean; onClose: () => void; run: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(''); // the server's answer, shown above the button (not on the field)
  const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return setError('Write why, for the activity log.');
    setBusy(true); setFailed('');
    try { await run(reason.trim()); } catch (err) { const x = explain(err); if (x.field) setError(x.message); else setFailed(x.message); setBusy(false); }
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="stack g16" onSubmit={go} noValidate>
        <p className="lead">{intro}</p>
        <Field label="Reason" area max={300} value={reason} onChange={v => { setReason(v); setError(''); }} error={error} />
{failed && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{failed}</span></p>}
        <button className={`btn ${danger ? 'danger' : 'primary'} block`} disabled={busy}>{busy ? 'Working…' : button}</button>
        <button type="button" className="btn text" onClick={onClose}>Cancel</button>
      </form>
    </Dialog>
  );
}

const Hold = ({ p, onClose, onDone }: { p: Found; onClose: () => void; onDone: () => void }) => (
  <Reasoned title={p.hidden ? `End the hold on ${p.name}?` : `Hold ${p.name}?`} onClose={onClose} button={p.hidden ? 'End hold' : 'Hold'}
    intro={p.hidden ? 'Other lathis will find this record again.' : 'Other lathis stop seeing this record while Saakh checks it. The lathis that locked them still see it, marked “Saakh is checking this record”.'}
    run={async r => { await call('admin_hide_person', { p_person_id: p.id, p_hidden: !p.hidden, p_reason: r }); onDone(); }} />
);

const LockAction = ({ p, l, onClose, onDone }: { p: Found; l: Lock; onClose: () => void; onDone: (m: string) => void }) => (
  <Reasoned title={l.admin_hidden ? `Restore ${l.firm}'s lock?` : `Remove ${l.firm}'s lock?`} onClose={onClose} button={l.admin_hidden ? 'Restore lock' : 'Remove lock'}
    intro={l.admin_hidden ? 'Other lathis will see this lock again.' : `Other lathis stop seeing ${l.firm}'s lock on ${p.name}. ${l.firm} sees it marked “Saakh is checking this record”. You can restore it.`}
    run={async r => { await call('admin_hide_lock', { p_firm_id: l.firm_id, p_person_id: p.id, p_hidden: !l.admin_hidden, p_reason: r }); onDone(l.admin_hidden ? 'Lock restored' : 'Lock removed'); }} />
);

const Erase = ({ p, onClose, onDone }: { p: Found; onClose: () => void; onDone: () => void }) => (
  <Reasoned title={`Erase ${p.name}?`} danger onClose={onClose} button="Erase for good"
    intro="This deletes the person, every lathi's lock on them and their history. It can't be undone. Use it when the person asks or the record is wrong."
    run={async r => {
      await call('admin_erase_person', { p_person_id: p.id, p_reason: r });
      if (p.photo_path) await supabase.storage.from('person-photos').remove([p.photo_path]); // best effort; the file is unreadable once no record points to it
      onDone();
    }} />
);

function Correct({ p, onClose, onDone }: { p: Found; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ name: p.name, phone: p.phone, gst: p.gst ?? '', a4: p.aadhaar_last4 ?? '', bank: '', site: p.site_location ?? '', reason: '' });
  const [removePhoto, setRemovePhoto] = useState(false);
  const [removeBank, setRemoveBank] = useState(false); // only the last 4 are kept: an empty field keeps the bank account
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (x: string) => { setV(o => ({ ...o, [k]: x })); setErrors(o => ({ ...o, [k]: undefined, form: undefined })); };
  const go = async (e: FormEvent) => {
    e.preventDefault();
    const f: Record<string, string> = {};
    if (!validName(v.name)) f.name = 'Enter the full name.';
    if (!validPhone(v.phone)) f.phone = 'Enter a 10-digit mobile number.';
    if (v.a4 && !/^[0-9]{4}$/.test(v.a4.trim())) f.a4 = 'Only the last 4 digits of Aadhaar.';
    if (v.gst && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v.gst.replace(/\s/g, '').toUpperCase())) f.gst = 'Enter the full 15-character GST number.';
    if (v.bank && !/^[0-9]{9,18}$/.test(v.bank.replace(/[\s-]/g, ''))) f.bank = 'A bank account number is 9 to 18 digits.';
    if (!v.reason.trim()) f.reason = 'Write why, for the activity log.';
    setErrors(f);
    if (Object.keys(f).length) { focusFirstError(); return; }
    setBusy(true);
    try {
      await call('admin_update_person', { p_person_id: p.id, p_name: cleanName(v.name), p_phone: normPhone(v.phone), p_gst: v.gst || null,
        p_aadhaar_last4: v.a4.trim() || null, p_bank_account: v.bank.replace(/[\s-]/g, '') || null, p_remove_bank: removeBank && !v.bank.trim(), p_site_location: v.site.trim() || null,
        p_remove_photo: removePhoto, p_reason: v.reason.trim() });
      if (removePhoto && p.photo_path) await supabase.storage.from('person-photos').remove([p.photo_path]);
      onDone();
    } catch (err) {
      const x = explain(err);
      setErrors({ form: x.field === 'phone' ? 'That mobile, GST or bank account belongs to someone else on Saakh.' : x.message }); // beside the Save button, where the admin is
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Correct ${p.name}`} onClose={onClose}>
      <form className="stack g16" onSubmit={go} noValidate>
        <Field label="Full name" value={v.name} onChange={set('name')} error={errors.name} autoComplete="off" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
        <Field label="Mobile number" value={v.phone} onChange={set('phone')} error={errors.phone} pre="+91" kind="phone" autoComplete="off" />
        <Field label="Aadhaar, last 4 digits" value={v.a4} onChange={set('a4')} error={errors.a4} kind="aadhaar4" />
        <Field label="GST number" value={v.gst} onChange={set('gst')} error={errors.gst} kind="gst" />
        <Field label="Bank account number" value={v.bank} onChange={set('bank')} error={errors.bank} kind="bank"
          placeholder={p.bank_last4 && !removeBank ? `•••• ${p.bank_last4}` : '9 to 18 digits'} />
        {p.bank_last4 && !v.bank.trim() && <label className="check"><input type="checkbox" checked={removeBank} onChange={e => setRemoveBank(e.target.checked)} /><span className="box"><Icon name="check" size={16} /></span>Remove the bank account</label>}
        <Field label="Site location" value={v.site} onChange={set('site')} maxLength={200} autoComplete="off" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
        {p.photo_path && <label className="check"><input type="checkbox" checked={removePhoto} onChange={e => setRemovePhoto(e.target.checked)} /><span className="box"><Icon name="check" size={16} /></span>Remove the photo</label>}
        <Field label="Reason" area max={300} value={v.reason} onChange={set('reason')} error={errors.reason} />
        {errors.form && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{errors.form}</span></p>}
        <button className="btn primary block" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn text" onClick={onClose}>Cancel</button>
      </form>
    </Dialog>
  );
}
