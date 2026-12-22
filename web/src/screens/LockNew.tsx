import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useSearchKey } from '../lib/searchkey';
import { useSession } from '../lib/session';
import { call } from '../lib/supabase';
import { explain } from '../lib/errors';
import { cleanName, normPhone, showPhone, validName, validPhone } from '../lib/phone';
import { prefill } from '../lib/query';
import { setPhoto, shrinkToJpeg } from '../lib/photo';
import type { Summary } from '../lib/record';
import { Icon } from '../ui/Icon';
import { cameFromApp, OwnerFrame, TopBar, useWide } from '../ui/Frames';
import { Field, focusFirstError } from '../ui/Field';
import { Avatar, PhotoField } from '../ui/Avatar';
import { TagFor } from './Check';

type Check = { match: 'phone' | 'gst' | 'bank' | 'possible' | 'none' | 'conflict' | 'on_hold'; person?: Summary };
type Errs = Partial<Record<'name' | 'phone' | 'aadhaar4' | 'gst' | 'bank' | 'site' | 'note' | 'form', string>>;
const GST = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

// Lock a new person (designs 19 and 54): name and mobile (both must), photo, then Aadhaar last 4, GST, bank
// (prompted if none), then site and note. "Check and lock" asks Saakh first whether this person is already there.
export function LockNew() {
  const { me } = useSession();
  const wide = useWide();
  const navigate = useNavigate();
  const location = useLocation();
  const start = prefill(useSearchKey().q);
  // What was typed before 'Open that record', kept on this screen's history step (the photo can't be kept)
  const draft = (location.state as { draft?: Partial<Record<'name' | 'phone' | 'a4' | 'gst' | 'bank' | 'site' | 'note', string>> } | null)?.draft ?? {};
  const [name, setName] = useState(draft.name ?? start.name ?? '');
  const [phone, setPhone] = useState(draft.phone ?? start.phone ?? '');
  const [a4, setA4] = useState(draft.a4 ?? start.aadhaar4 ?? '');
  const [gst, setGst] = useState(draft.gst ?? start.gst ?? '');
  const [bank, setBank] = useState(draft.bank ?? start.bank ?? '');
  const [site, setSite] = useState(draft.site ?? '');
  const [note, setNote] = useState(draft.note ?? '');
  const [photo, setPhotoFile] = useState<Blob | null>(null);
  const [errors, setErrors] = useState<Errs>({});
  const [prompt, setPrompt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Check | null>(null);
  const aadhaarRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLDivElement>(null);
  // The check step ('Already in Saakh', 'Check before you lock'): the phone's back gesture returns to the form, with what was typed
  useEffect(() => {
    const CW = (globalThis as { CloseWatcher?: new () => { onclose: (() => void) | null; destroy(): void } }).CloseWatcher;
    if (!found || !CW) return;
    const w = new CW();
    w.onclose = () => setFound(null);
    return () => w.destroy();
  }, [found]);
  if (me?.kind !== 'master') return <Navigate to="/home" replace />;

  const clear = (k: keyof Errs, set: (v: string) => void) => (v: string) => { set(v); setErrors(x => ({ ...x, [k]: undefined, form: undefined })); };
  const ids = () => ({ a4: a4.replace(/\s/g, ''), gst: gst.replace(/\s/g, '').toUpperCase(), bank: bank.replace(/[\s-]/g, '') });

  const lock = async () => {
    const v = ids();
    setBusy(true);
    try {
      const id = await call<string>('lock_person', {
        p_phone: normPhone(phone), p_name: cleanName(name), p_gst: v.gst || null, p_aadhaar_last4: v.a4 || null,
        p_bank_account: v.bank || null, p_site_location: site.trim() || null, p_note: note.trim() || null,
      });
      let toast = 'Locked. Other lathis now see your lock.';
      if (photo) {
        try { await setPhoto(id, await shrinkToJpeg(photo)); }
        catch { toast = "Locked. The photo didn't upload: add it from Edit."; }
      }
      navigate(`/person/${id}`, { replace: true, state: { toast, from: '/home' } });
    } catch (err) {
      const x = explain(err);
      setFound(null);
      setErrors(x.field && x.field !== 'phone' ? { [x.field]: x.message } : { form: /conflict/.test(String((err as { message?: string })?.message)) ? CONFLICT : x.message });
      setBusy(false);
    }
  };

  const send = async (e: FormEvent | null, skipPrompt = false) => {
    e?.preventDefault();
    const v = ids();
    const errs: Errs = {};
    if (!validName(name)) errs.name = "Enter the customer's full name.";
    if (!validPhone(phone)) errs.phone = 'Enter a 10-digit mobile number.';
    if (v.a4 && !/^[0-9]{4}$/.test(v.a4)) errs.aadhaar4 = 'Only the last 4 digits of Aadhaar.';
    if (v.gst && !GST.test(v.gst)) errs.gst = 'Enter the full 15-character GST number.';
    if (v.bank && !/^[0-9]{9,18}$/.test(v.bank)) errs.bank = 'A bank account number is 9 to 18 digits.';
    if (site.trim() && (site.trim().length < 2 || site.trim().length > 200)) errs.site = 'Write the site in 2 to 200 letters.';
    if (note.length > 300) errs.note = 'Keep the note under 300 letters.';
    setErrors(errs);
    if (Object.keys(errs).length) { focusFirstError(); return; }
    if (!v.a4 && !v.gst && !v.bank && !skipPrompt) { setPrompt(true); requestAnimationFrame(() => promptRef.current?.scrollIntoView({ block: 'center' })); return; }
    setPrompt(false);
    setBusy(true);
    try {
      const c = await call<Check>('check_person', {
        p_phone: normPhone(phone), p_name: cleanName(name), p_gst: v.gst || null, p_aadhaar_last4: v.a4 || null, p_bank_account: v.bank || null,
      });
      if (c.match === 'none') return lock();
      setBusy(false);
      if (c.match === 'conflict') return setErrors({ form: CONFLICT });
      if (c.match === 'on_hold') return setErrors({ form: "Saakh is checking this person's record. They can't be locked right now." });
      setFound(c);
    } catch (err) {
      const x = explain(err);
      setErrors(x.field ? { [x.field]: x.message } : { form: x.message });
      setBusy(false);
    }
  };

  if (found?.person) {
    const s = found.person;
    const open = (to: string) => navigate(to, { replace: true, state: { from: '/home', note } }); // in this screen's place, as locking does
    const look = (to: string) => { // a look at a possible match: Back returns to this form, filled in
      navigate({ search: location.search }, { replace: true, state: { draft: { name, phone, a4, gst, bank, site, note } } });
      navigate(to, { state: { from: '/home', note } });
    };
    // Phone: buttons at the bottom; PC: a readable column with the buttons under it.
    const screen = (title: string, body: ReactNode, actions: (block: boolean) => ReactNode) => wide
      ? <OwnerFrame phoneTop={null}><div className="stack g24" style={{ maxWidth: 720 }}><h1 className="pc-title">{title}</h1>{body}
          <div className="hrow wrap">{actions(false)}</div></div></OwnerFrame>
      : <OwnerFrame tabs={false} phoneTop={<TopBar title={title} back={() => setFound(null)} />} dock={actions(true)}>{body}</OwnerFrame>;
    const card = <div className="list"><div className="row"><Avatar path={s.photo_path} name={s.name} /><span className="grow"><span className="name">{s.name}</span>
      <span className="line2 num">{showPhone(s.phone)}</span></span><TagFor s={s} /></div></div>;
    if (found.match === 'possible') {
      return screen('Check before you lock', <>
        <div className="verdict warn"><p className="big" style={{ fontSize: 20 }}><Icon name="alert" />This may be the same person</p>
          <p>Same Aadhaar last 4 and a similar name are already in Saakh.</p></div>
        <section aria-labelledby="cmp-h"><div className="section-h"><h2 id="cmp-h">Compare</h2></div>
          <table className="tbl"><thead><tr><th><span className="sr">Detail</span></th><th>You typed</th><th>In Saakh</th></tr></thead><tbody>
            <tr><td className="dim">Name</td><td><b>{cleanName(name)}</b></td><td><b>{s.name}</b></td></tr>
            <tr><td className="dim">Mobile</td><td className="num">{showPhone(normPhone(phone))}</td><td className="num">{showPhone(s.phone)}</td></tr>
            <tr><td className="dim">Aadhaar, last 4</td><td className="num">{ids().a4}</td><td className="num">{s.aadhaar_last4}</td></tr>
          </tbody></table></section>
        {card}</>,
        block => <><button className={`btn primary${block ? ' block' : ''}`} onClick={() => look(`/person/${s.id}`)}>Open that record</button>
          <button className={`btn secondary${block ? ' block' : ''}`} disabled={busy} onClick={lock}>{busy ? 'Locking…' : 'No, someone else. Lock as new'}</button></>);
    }
    const what = found.match === 'phone' ? showPhone(normPhone(phone)) : found.match === 'gst' ? `GST ${ids().gst}` : 'This bank account';
    return screen('Already in Saakh', <>
      <p className="lead"><span className="num">{what}</span> already belongs to this person.{s.locked_by_me ? ' Your lathi has locked them already.' : ''}</p>
      {card}</>,
      block => <><button className={`btn primary${block ? ' block' : ''}`} onClick={() => open(s.locked_by_me ? `/person/${s.id}` : `/person/${s.id}/lock`)}>
        {s.locked_by_me ? 'Open record' : 'Open record to lock'}</button>
        <button className="btn text" onClick={() => setFound(null)}>Change the details</button></>);
  }

  const who = (
    <section className="fieldset" aria-labelledby="who-h"><h2 id="who-h">Who is it?</h2>
      <Field label="Full name" value={name} onChange={clear('name', setName)} error={errors.name} placeholder="e.g. Rahul Mane" autoComplete="off" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
      <Field label="Mobile number" value={phone} onChange={clear('phone', setPhone)} error={errors.phone} pre="+91" kind="phone" placeholder="9815000001" autoComplete="off" />
      <PhotoField picked={photo} removed={false} onPick={setPhotoFile} onRemove={() => setPhotoFile(null)} />
    </section>
  );
  const findThem = (
    <section className="fieldset" aria-labelledby="find-h"><h2 id="find-h">Help other lathis find them</h2>
      {prompt && <div className="prompt" role="status" ref={promptRef}><b>Add Aadhaar, GST or bank?</b>None is filled in. One of them helps other lathis find this customer.
        <div className="hrow"><button type="button" className="btn secondary small" onClick={() => { setPrompt(false); aadhaarRef.current?.querySelector('input')?.focus(); }}>Add one</button>
          <button type="button" className="btn text small" onClick={() => send(null, true)}>Lock without them</button></div></div>}
      <div ref={aadhaarRef}><Field label="Aadhaar, last 4 digits" value={a4} onChange={clear('aadhaar4', setA4)} error={errors.aadhaar4} kind="aadhaar4" placeholder="4821" autoComplete="off" /></div>
      <Field label="GST number" value={gst} onChange={clear('gst', setGst)} error={errors.gst} kind="gst" placeholder="e.g. 27ABCPM4821K1ZQ" autoComplete="off" />
      <Field label="Bank account number" value={bank} onChange={clear('bank', setBank)} error={errors.bank} kind="bank" placeholder="9 to 18 digits" autoComplete="off" />
    </section>
  );
  const what = (
    <section className="fieldset" aria-labelledby="what-h"><h2 id="what-h">What happened</h2>
      <Field label="Site location" value={site} onChange={clear('site', setSite)} error={errors.site} maxLength={200} placeholder="e.g. Hinjewadi Phase 2, Pune" autoComplete="off" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
      <Field label="Note for other lathis" area max={300} value={note} onChange={clear('note', setNote)} error={errors.note} placeholder="e.g. took 200 props, stopped answering calls" />
    </section>
  );
  const button = <button className="btn primary block" disabled={busy}><Icon name="lock" />{busy ? 'Checking…' : 'Check and lock'}</button>;
  const formError = errors.form && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{errors.form}</span></p>;

  if (wide) {
    return (
      <form onSubmit={send} noValidate>
        <OwnerFrame phoneTop={null}>
          <div className="title-row"><h1 className="pc-title">Lock a new person</h1></div>
          <div className="panel" style={{ padding: 24 }}>
            <div className="cols-2"><div className="stack g24">{who}</div><div className="stack g24">{findThem}{what}</div></div>
            <div className="hrow" style={{ justifyContent: 'flex-end', marginTop: 24, paddingTop: 24, borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}>
              {formError}<button type="button" className="btn text" onClick={() => (cameFromApp() ? navigate(-1) : navigate('/home', { replace: true }))}>Cancel</button>
              <button className="btn primary" disabled={busy}><Icon name="lock" />{busy ? 'Checking…' : 'Check and lock'}</button></div>
          </div>
        </OwnerFrame>
      </form>
    );
  }
  return (
    <form onSubmit={send} noValidate>
      <OwnerFrame tabs={false} phoneTop={<TopBar title="Lock a new person" back="/home" />} dock={<>{formError}{button}</>}>
        {who}{findThem}{what}
      </OwnerFrame>
    </form>
  );
}

const CONFLICT = 'These details belong to different people on Saakh. Check the mobile, GST and bank account, or message Saakh.';
