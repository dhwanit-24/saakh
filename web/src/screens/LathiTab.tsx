import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useSession } from '../lib/session';
import { call } from '../lib/supabase';
import { explain } from '../lib/errors';
import { cleanName, normPhone, showPhone, validName, validPhone } from '../lib/phone';
import { showDate, todayIST } from '../lib/dates';
import { countdown, showCode } from '../lib/code';
import { waShare } from '../lib/whatsapp';
import { STAFF_MAX, useStaff, type Staff } from '../lib/staff';
import { Icon } from '../ui/Icon';
import { cameFromApp, OwnerFrame, Role, TopBar, useWide } from '../ui/Frames';
import { Dialog, Toast } from '../ui/Dialog';
import { SignOutButton, SignOutOthersButton } from '../ui/SignOut';
import { Field, focusFirstError } from '../ui/Field';
import { SectionList } from '../ui/SectionList';

const initials = (name: string) => name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
const ago = (iso?: string | null) => {
  if (!iso) return '';
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  return m < 1 ? 'just now' : m === 1 ? '1 min ago' : `${m} min ago`;
};
const site = () => window.location.origin;

// A message for the Lathi tab when a phone page steps back to it (Back can't carry it): used only right away.
let pending = { msg: '', at: 0 };
const backToLathi = (navigate: ReturnType<typeof useNavigate>, msg: string, steps = 1) => {
  // step back only over Saakh's own screens in this tab; otherwise open the Lathi tab in this screen's place
  if (cameFromApp() && ((window.history.state as { idx?: number } | null)?.idx ?? 0) - steps >= 0) { pending = { msg, at: Date.now() }; navigate(-steps); }
  else navigate('/lathi', { replace: true, state: { toast: msg } });
};

function useToast() {
  const [toast, setToast] = useState(() => {
    const m = Date.now() - pending.at < 3000 ? pending.msg : '';
    pending = { msg: '', at: 0 };
    return m;
  });
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);
  return [toast, setToast] as const;
}

function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the code stays on screen to read out */ }
  };
  return [copied, copy] as const;
}

// ------------------------------------------------------------------ a PIN, shown once
function PinShown({ pin, name, phone, onDone }: { pin: string; name: string; phone: string; onDone: () => void }) {
  const { me } = useSession();
  const [copied, copy] = useCopy();
  const message = `Your Saakh staff PIN for ${me?.firm?.name}: ${showCode(pin)}. Sign in at ${site()}/staff with your mobile ${showPhone(phone)}. Your owner then approves your phone.`;
  return (
    <div className="stack g16">
      <section className="panel pad stack g12" aria-label="PIN"><span className="sub">PIN for {name} · {showPhone(phone)}</span>
        <span className="figure-code">{showCode(pin)}</span><span className="meta">Saakh shows this PIN only now.</span></section>
      <div className="hrow"><button type="button" className="btn secondary" style={{ flex: 1 }} onClick={() => copy(pin)}><Icon name="copy" />{copied ? 'Copied' : 'Copy PIN'}</button>
        <a className="btn secondary" style={{ flex: 1 }} href={waShare(message)} target="_blank" rel="noreferrer"><Icon name="whatsapp" />WhatsApp</a></div>
      <button type="button" className="btn primary block" onClick={onDone}>Done</button>
    </div>
  );
}

// ------------------------------------------------------------------ the join code (staff with Google)
type Code = { code: string; expires_at: string };
function JoinCode() {
  const { me } = useSession();
  const [code, setCode] = useState<Code | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [copied, copy] = useCopy();
  const [attempt, setAttempt] = useState(0);
  const fresh = async () => {
    setError(''); setCode(null); // the old code stops working on the server at once, so it leaves the screen at once
    try { setCode(await call<Code>('create_staff_code')); } catch (e) { setError(explain(e).message); }
  };
  // Show the code already given out; make one only if there is none. A screen opened and closed at once
  // (React's development double run, or a fast tap back) must not make a second code that cancels the first.
  useEffect(() => {
    let gone = false;
    (async () => {
      try {
        const current = await call<Code | null>('current_staff_code');
        if (gone) return;
        const shown = current ?? await call<Code>('create_staff_code');
        if (!gone) setCode(shown);
      } catch (e) { if (!gone) setError(explain(e).message); }
    })();
    return () => { gone = true; };
  }, [attempt]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  if (error) return <div className="stack g12"><p className="err" role="alert"><Icon name="alert" size={16} />{error}</p>
    <button type="button" className="btn secondary block" onClick={() => { setError(''); setAttempt(a => a + 1); }}><Icon name="refresh" size={16} />Try again</button></div>;
  if (!code) return <p className="sub">Making a code…</p>;
  const left = new Date(code.expires_at).getTime() - now;
  if (left <= 0) {
    return (
      <div className="stack g12">
        <div className="empty"><p><b>This code has run out</b></p></div>
        <button type="button" className="btn primary block" onClick={fresh}><Icon name="refresh" size={16} />New code</button>
      </div>
    );
  }
  const message = `Your Saakh join code for ${me?.firm?.name}: ${showCode(code.code)}. It works once, for 10 minutes. Sign in with Google, then join at ${site()}/join`;
  return (
    <div className="stack g12">
      <section className="panel pad stack g12" aria-label="Join code"><span className="sub">Join code</span>
        <span className="figure-code">{showCode(code.code)}</span>
        <div className="bar"><i style={{ width: `${Math.min(100, (left / 600_000) * 100)}%` }} /></div>
        <span className="meta num">Works once, for {countdown(left)} more</span></section>
      <div className="hrow"><button type="button" className="btn secondary" style={{ flex: 1 }} onClick={() => copy(code.code)}><Icon name="copy" />{copied ? 'Copied' : 'Copy code'}</button>
        <a className="btn secondary" style={{ flex: 1 }} href={waShare(message)} target="_blank" rel="noreferrer"><Icon name="whatsapp" />WhatsApp</a></div>
      <button type="button" className="btn text" style={{ alignSelf: 'flex-start' }} onClick={fresh}><Icon name="refresh" size={16} />New code</button>
    </div>
  );
}

// ------------------------------------------------------------------ Add staff: the two ways
type Way = 'choose' | 'google' | 'pin' | 'shown';
// step: the phone page keeps the step in its address, so Back returns to the two ways; the PC popup keeps it here.
function AddStaff({ count, onDone, step }: { count: number; onDone: () => void; step?: [Way, (w: Way) => void] }) {
  const own = useState<Way>('choose');
  const [asked, setWay] = step ?? own;
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<{ name?: string; phone?: string; form?: string }>({});
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const way = asked === 'shown' && !pin ? 'choose' : asked; // a PIN is shown once: never again after a refresh or Back

  if (count >= STAFF_MAX && way !== 'shown') return <div className="empty"><p><b>All {STAFF_MAX} staff places are used</b></p><p className="sub">Remove someone to add another.</p></div>;
  if (way === 'google') return <JoinCode />;
  if (way === 'shown') return <PinShown pin={pin} name={cleanName(name)} phone={normPhone(phone)} onDone={onDone} />;
  if (way === 'pin') {
    const make = async (e: FormEvent) => {
      e.preventDefault();
      const found: typeof errors = {};
      if (!validName(name)) found.name = "Enter the staff member's name.";
      if (!validPhone(phone)) found.phone = 'Enter their 10-digit mobile number.';
      setErrors(found);
      if (Object.keys(found).length) { focusFirstError(); return; }
      setBusy(true);
      try { setPin((await call<{ pin: string }>('create_staff_pin', { p_name: cleanName(name), p_phone: normPhone(phone) })).pin); setWay('shown'); }
      catch (err) { const x = explain(err); setErrors(x.field === 'phone' ? { phone: x.message } : { form: x.message }); }
      setBusy(false);
    };
    return (
      <form className="stack g16" onSubmit={make} noValidate>
        <Field label="Staff name" value={name} onChange={v => { setName(v); setErrors(x => ({ ...x, name: undefined })); }} error={errors.name} placeholder="e.g. Sunil Kadam" autoComplete="off" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
        <Field label="Their mobile number" value={phone} onChange={v => { setPhone(v); setErrors(x => ({ ...x, phone: undefined })); }} error={errors.phone}
          pre="+91" kind="phone" placeholder="9876543210" autoComplete="off" />
        {errors.form && <p className="err" role="alert"><Icon name="alert" size={16} />{errors.form}</p>}
        <button className="btn primary block" disabled={busy}>{busy ? 'Making…' : 'Make PIN'}</button>
      </form>
    );
  }
  return (
    <div className="stack g12">
      <div className="list">
        <button type="button" className="row" onClick={() => setWay('google')}><Icon name="user" size={24} /><span className="grow"><span className="name">They have Google</span>
          <span className="line2 wrap">They sign in with Google and type a join code.</span></span><Icon name="chev" /></button>
        <button type="button" className="row" onClick={() => setWay('pin')}><Icon name="phone" size={24} /><span className="grow"><span className="name">They don't have Google</span>
          <span className="line2 wrap">They sign in with their mobile and a PIN; you approve their phone.</span></span><Icon name="chev" /></button>
      </div>
      <p className="meta num">{count} of {STAFF_MAX} staff places used</p>
    </div>
  );
}

// ------------------------------------------------------------------ one staff member: approve, new PIN, remove
const STATE_TEXT: Record<Staff['state'], string> = {
  active: 'Active', new: 'Not signed in yet', waiting: 'Wants to sign in', locked: 'Locked after wrong PINs',
};

function StaffDialog({ s, onClose, onChanged }: { s: Staff; onClose: () => void; onChanged: (msg: string) => void }) {
  const [step, setStep] = useState<'main' | 'remove' | 'pin'>('main');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(explain(e).message); } setBusy(false); };

  let body: ReactNode;
  if (step === 'pin') body = <PinShown pin={pin} name={s.name} phone={s.phone} onDone={() => onChanged(`New PIN made for ${s.name}`)} />;
  else if (step === 'remove') {
    body = (
      <div className="stack g12">
        <p className="lead">They can't use Saakh for your lathi any more. Their phone is signed out.</p>
        <button type="button" className="btn danger block" disabled={busy} onClick={() => run(async () => {
          if (s.kind === 'pin') await call('remove_staff_pin', { p_id: s.pin_id }); else await call('remove_staff', { p_user_id: s.user_id });
          onChanged(`${s.name} removed`);
        })}><Icon name="trash" size={16} />{busy ? 'Removing…' : 'Remove'}</button>
        <button type="button" className="btn text" onClick={() => { setError(''); setStep('main'); }}>Cancel</button>
      </div>
    );
  } else {
    body = (
      <div className="stack g12">
        <dl className="kv">
          <div><dt>Mobile</dt><dd>{showPhone(s.phone)}</dd></div>
          <div><dt>Signs in with</dt><dd>{s.kind === 'google' ? 'Google' : 'Mobile and PIN'}</dd></div>
          <div><dt>Now</dt><dd>{STATE_TEXT[s.state]}{s.state === 'waiting' ? ` · ${ago(s.requested_at)}` : ''}</dd></div>
        </dl>
        {s.state === 'waiting' && <MatchNumber s={s} />}
        {s.state === 'waiting' && <div className="hrow">
          <button type="button" className="btn primary" style={{ flex: 1 }} disabled={busy} onClick={() => run(async () => { await call('approve_staff_request', { p_id: s.request_id }); onChanged(`${s.name} can sign in now`); })}>
            <Icon name="check" />Approve</button>
          <button type="button" className="btn danger" style={{ flex: 1 }} disabled={busy} onClick={() => run(async () => { await call('reject_staff_request', { p_id: s.request_id }); onChanged('Request turned down'); })}>
            <Icon name="x" size={16} />Not them</button>
        </div>}
        {s.kind === 'pin' && <button type="button" className="btn secondary block" disabled={busy}
          onClick={() => run(async () => { setPin((await call<{ pin: string }>('new_staff_pin', { p_id: s.pin_id })).pin); setStep('pin'); })}>
          <Icon name="refresh" size={16} />New PIN</button>}
        <button type="button" className="btn danger block" disabled={busy} onClick={() => { setError(''); setStep('remove'); }}><Icon name="trash" size={16} />Remove {s.name.split(' ')[0]}</button>
      </div>
    );
  }
  return (
    <Dialog title={step === 'remove' ? `Remove ${s.name}?` : s.name} onClose={onClose}>
      {error && <p className="err" role="alert"><Icon name="alert" size={16} />{error}</p>}
      {body}
    </Dialog>
  );
}

// The phone asking to sign in shows the same 2-digit number: someone else who has the PIN shows a different one.
const MatchNumber = ({ s }: { s: Staff }) => (
  <section className="panel pad stack g12" aria-label="Number on their phone">
    <span className="sub">Ask {s.name.split(' ')[0]} which number their phone shows</span>
    <span className="figure-code">{s.number}</span>
    {s.moves && <span className="meta">Approving signs {s.name.split(' ')[0]} out of their old phone.</span>}
  </section>
);

// error: the list couldn't load (weak signal); it tries again by itself every 10 seconds, and Try again asks at once
function StaffList({ list, onOpen, error, retry }: { list: Staff[] | null; onOpen: (s: Staff) => void; error?: string; retry?: () => void }) {
  if (!list && error) return <div className="empty"><Icon name="alert" size={24} /><p><b>Couldn't load your staff</b></p><p className="sub">{error}</p>
    {retry && <button type="button" className="btn secondary" onClick={retry}><Icon name="refresh" size={16} />Try again</button>}</div>;
  if (!list) return <div className="list"><div className="row"><span className="sub">Loading…</span></div></div>;
  if (!list.length) return <div className="empty"><p><b>No staff yet</b></p></div>;
  return (
    <div className="list">
      {list.map(s => (
        <button type="button" className="row" key={`${s.kind}-${s.pin_id ?? s.user_id}`} onClick={() => onOpen(s)}>
          <span className="avatar" aria-hidden="true">{initials(s.name)}</span>
          <span className="grow"><span className="name">{s.name}</span>
            <span className="line2 num wrap">{s.state === 'active' ? `${showPhone(s.phone)} · ${s.kind === 'google' ? 'Google' : 'PIN'}` : STATE_TEXT[s.state]}</span></span>
          {s.state === 'waiting' && <span className="tag warn">Approve</span>}
          {s.state === 'locked' && <span className="tag locked"><Icon name="lock" size={14} />Locked</span>}
          <Icon name="chev" />
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Home: phones waiting for the owner
export function RequestsStrip() {
  const { me } = useSession();
  const owner = me?.kind === 'master';
  const { list, reload } = useStaff(owner);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Staff | null>(null);
  const waiting = (list ?? []).filter(s => s.state === 'waiting');
  if (!owner || !waiting.length) return null;
  const act = async (fn: string, id?: number | null) => {
    setBusy(true); setError('');
    try { await call(fn, { p_id: id }); await reload(); } catch (e) { setError(explain(e).message); }
    setBusy(false);
  };
  return (
    <>
      {waiting.map(s => (
        <div className="notice info" key={s.pin_id} role="status"><Icon name="users" size={16} />
          <div><b>{s.name} wants to sign in</b>Ask {s.name.split(' ')[0]} which number their phone shows: <span className="num strong">{s.number}</span> · {ago(s.requested_at)}
            {s.moves && <><br />Approving signs them out of their old phone.</>}
            <div className="hrow" style={{ marginTop: 8 }}>
              {/* Approve opens the popup, which keeps this request: if another phone asks meanwhile, approving fails */}
              <button className="btn primary small" disabled={busy} onClick={() => setOpen(s)}>Approve</button>
              <button className="btn danger small" disabled={busy} onClick={() => act('reject_staff_request', s.request_id)}>Not them</button></div></div></div>
      ))}
      {error && <p className="err" role="alert"><Icon name="alert" size={16} />{error}</p>}
      {open && <StaffDialog s={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); reload(); }} />}
    </>
  );
}

// ------------------------------------------------------------------ Edit lathi details
function EditLathi({ onSaved }: { onSaved: () => void }) {
  const { me, refresh } = useSession();
  const firm = me!.firm!;
  const [owner, setOwner] = useState(firm.owner_name);
  const [lathi, setLathi] = useState(firm.name);
  const [phone, setPhone] = useState(firm.phone);
  const [place, setPlace] = useState(firm.location);
  const [errors, setErrors] = useState<{ owner?: string; lathi?: string; phone?: string; place?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const clear = (k: keyof typeof errors, set: (v: string) => void) => (v: string) => { set(v); setErrors(x => ({ ...x, [k]: undefined, form: undefined })); };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const found: typeof errors = {};
    if (!validName(owner)) found.owner = 'Enter the owner name.';
    if (!validName(lathi)) found.lathi = "Enter the lathi's name.";
    if (!validPhone(phone)) found.phone = 'Enter a 10-digit mobile number.';
    if (!validName(place)) found.place = 'Enter the city or area.';
    setErrors(found);
    if (Object.keys(found).length) { focusFirstError(); return; }
    setBusy(true);
    try {
      await call('update_firm', { p_firm_name: cleanName(lathi), p_owner_name: cleanName(owner), p_phone: normPhone(phone), p_location: cleanName(place) });
      await refresh();
      onSaved();
    } catch (err) { const x = explain(err); setErrors(x.field === 'phone' ? { phone: x.message } : { form: x.message }); setBusy(false); }
  };
  return (
    <form className="stack g16" onSubmit={save} noValidate>
      <div className="fieldset">
        <Field label="Owner name" value={owner} onChange={clear('owner', setOwner)} error={errors.owner} autoComplete="name" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
        <Field label="Lathi name" value={lathi} onChange={clear('lathi', setLathi)} error={errors.lathi} autoComplete="organization" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
        <Field label="Mobile number" value={phone} onChange={clear('phone', setPhone)} error={errors.phone} pre="+91" kind="phone" autoComplete="tel-national" />
        <Field label="City or area" value={place} onChange={clear('place', setPlace)} error={errors.place} autoComplete="address-level2" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
      </div>
      {errors.form && <p className="err" role="alert"><Icon name="alert" size={16} />{errors.form}</p>}
      <button className="btn primary block" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
    </form>
  );
}

// ------------------------------------------------------------------ the Lathi tab
const PlanCard = ({ until, daysLeft }: { until: string; daysLeft: number | null }) => (
  <div className="plan"><span className="sub" style={{ color: 'inherit' }}>Plan paid until</span>
    <span className="v">{showDate(until, todayIST(), true)}</span>
    {daysLeft !== null && <span className="meta" style={{ color: 'inherit' }}>{daysLeft === 1 ? '1 day left' : `${daysLeft} days left`}</span>}</div>
);

export function Lathi() {
  const { me, device } = useSession();
  const wide = useWide();
  const navigate = useNavigate();
  const location = useLocation();
  const firm = me!.firm!;
  const owner = me!.kind === 'master';
  const { list, error: staffError, reload } = useStaff(owner);
  const [open, setOpen] = useState<Staff | null>(null);
  const [popup, setPopup] = useState<'' | 'add' | 'edit'>('');
  const [toast, setToast] = useToast();
  useEffect(() => {
    const msg = (location.state as { toast?: string } | null)?.toast;
    if (msg) { setToast(msg); navigate('.', { replace: true, state: null }); }
  }, [location.state, navigate, setToast]);

  const staff = list ?? [];
  const changed = (msg: string) => { setOpen(null); setPopup(''); setToast(msg); reload(); };

  const kv = owner ? (
    <dl className="kv"><div><dt>Owner</dt><dd>{firm.owner_name}</dd></div><div><dt>Mobile</dt><dd>{showPhone(firm.phone)}</dd></div><div><dt>City or area</dt><dd>{firm.location}</dd></div></dl>
  ) : (
    <dl className="kv"><div><dt>Owner</dt><dd>{firm.owner_name}</dd></div><div><dt>Owner's mobile</dt><dd>{showPhone(firm.phone)}</dd></div><div><dt>You</dt><dd>{me!.name} · Staff</dd></div></dl>
  );
  const help = (
    <div className="list">
      <Link className="row" to="/help"><Icon name="help" /><span className="grow"><span className="name">Get help</span></span><Icon name="chev" /></Link>
      <Link className="row" to="/rules"><Icon name="rules" /><span className="grow"><span className="name">Saakh rules</span></span><Icon name="chev" /></Link>
      <Link className="row" to="/privacy"><Icon name="shield" /><span className="grow"><span className="name">Privacy policy</span></span><Icon name="chev" /></Link>
      <Link className="row" to="/terms"><Icon name="list" /><span className="grow"><span className="name">Terms</span></span><Icon name="chev" /></Link>
      {!device && <SignOutOthersButton className="row"><Icon name="shield" /><span className="grow"><span className="name">Sign out other devices</span></span></SignOutOthersButton>}
      <SignOutButton className="row"><Icon name="logout" /><span className="grow"><span className="name">Sign out</span></span></SignOutButton>
    </div>
  );
  const plan = owner && firm.paid_until ? <PlanCard until={firm.paid_until} daysLeft={firm.days_left} /> : null;
  const addButton = (block: boolean) => staff.length < STAFF_MAX && (wide
    ? <button className={`btn secondary ${block ? 'block' : 'small'}`} style={block ? { marginTop: 12 } : { alignSelf: 'flex-start' }} onClick={() => setPopup('add')}><Icon name="plus" size={16} />Add staff</button>
    : <Link className="btn secondary block" style={{ marginTop: 12 }} to="/lathi/add-staff"><Icon name="plus" />Add staff</Link>);

  const popups = (
    <>
      {open && <StaffDialog s={open} onClose={() => setOpen(null)} onChanged={changed} />}
      {popup === 'add' && <Dialog title="Add staff" onClose={() => { setPopup(''); reload(); }}><AddStaff count={staff.length} onDone={() => changed('Staff added')} /></Dialog>}
      {popup === 'edit' && <Dialog title="Edit lathi" onClose={() => setPopup('')}><EditLathi onSaved={() => changed('Saved')} /></Dialog>}
      {toast && <Toast><Icon name="check" size={16} />{toast}</Toast>}
    </>
  );

  if (wide) {
    return (
      <OwnerFrame phoneTop={null}>
        <div className="title-row"><h1 className="pc-title">{firm.name}</h1></div>
        <SectionList sections={[
          { id: 'details', name: 'Lathi details', body: <div className="stack g12">{kv}
            {owner && <button className="btn secondary small" style={{ alignSelf: 'flex-start' }} onClick={() => setPopup('edit')}><Icon name="pencil" size={16} />Edit details</button>}</div> },
          ...(plan ? [{ id: 'plan', name: 'Plan', body: plan }] : []),
          ...(owner ? [{ id: 'staff', name: 'Staff', meta: list ? `${list.length} of ${STAFF_MAX}` : '', body: <div className="stack g12"><StaffList list={list} onOpen={setOpen} error={staffError} retry={reload} />{addButton(false)}</div> }] : []),
          { id: 'help', name: 'Help', body: help },
        ]} />
        {popups}
      </OwnerFrame>
    );
  }
  return (
    <OwnerFrame phoneTop={<TopBar title="Lathi" end={<Role />} />}>
      <section aria-labelledby="ld-h"><div className="section-h"><h2 id="ld-h">{firm.name}</h2>
        {owner && <Link className="btn text small" to="/lathi/edit"><Icon name="pencil" size={16} />Edit</Link>}</div>{kv}</section>
      {!owner && <a className="btn secondary block" href={`tel:+91${firm.phone}`}><Icon name="phone" />Call {firm.owner_name.split(' ')[0]}</a>}
      {plan && <section aria-label="Plan">{plan}</section>}
      {owner && <section aria-labelledby="st-h"><div className="section-h"><h2 id="st-h">Staff</h2>{list && <span className="meta num">{list.length} of {STAFF_MAX}</span>}</div>
        <StaffList list={list} onOpen={setOpen} error={staffError} retry={reload} />{addButton(true)}</section>}
      {help}
      {popups}
    </OwnerFrame>
  );
}

// ------------------------------------------------------------------ phone pages for Add staff and Edit lathi
export function AddStaffPage() {
  const { me } = useSession();
  const { list, error: staffError } = useStaff(me?.kind === 'master');
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // this tab's history step where Add staff opened (the PIN form and the PIN shown are always one step after it, even after a reload)
  const opened = useRef(((window.history.state as { idx?: number } | null)?.idx ?? 0) - (params.get('way') ? 1 : 0));
  if (me?.kind !== 'master') return <Navigate to="/lathi" replace />;
  const asked = params.get('way');
  const way: Way = asked === 'google' || asked === 'pin' || asked === 'shown' ? asked : 'choose';
  const setWay = (w: Way) => setParams(w === 'choose' ? {} : { way: w }, { replace: w === 'shown' });
  // Done steps back over every step of Add staff to the Lathi tab
  const done = () => backToLathi(navigate, 'Staff added', ((window.history.state as { idx?: number } | null)?.idx ?? 0) - opened.current + 1);
  return (
    <OwnerFrame tabs={false} phoneTop={<TopBar title="Add staff" back="/lathi" />}>
      {list ? <AddStaff count={list.length} onDone={done} step={[way, setWay]} />
        : staffError ? <p className="err" role="alert"><Icon name="alert" size={16} />{staffError}</p> : <p className="sub">Loading…</p>}
    </OwnerFrame>
  );
}

export function EditLathiPage() {
  const { me } = useSession();
  const navigate = useNavigate();
  if (me?.kind !== 'master') return <Navigate to="/lathi" replace />;
  return (
    <OwnerFrame tabs={false} phoneTop={<TopBar title="Edit lathi" back="/lathi" />}>
      <EditLathi onSaved={() => backToLathi(navigate, 'Saved')} />
    </OwnerFrame>
  );
}
