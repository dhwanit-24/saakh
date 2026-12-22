import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useSession } from '../lib/session';
import { call } from '../lib/supabase';
import { routeFor } from '../lib/route';
import { explain } from '../lib/errors';
import { cleanName, normPhone, validName, validPhone } from '../lib/phone';
import { GoogleG, Icon } from '../ui/Icon';
import { BrandBar, Mark, SoloFrame, TopBar, useWide } from '../ui/Frames';
import { Field, focusFirstError } from '../ui/Field';
import { Wait } from './Status';

// Only `npm run dev` loads this; in the real build the condition is false and the file is left out.
const DevSignIn = import.meta.env.DEV ? lazy(() => import('./DevSignIn')) : null;
const Dev = () => (DevSignIn ? <Suspense fallback={null}><DevSignIn /></Suspense> : null);

// What a check looks like: a sample customer, not a real one.
const Example = () => (
  <>
    <div className="list"><div className="row">
      <img className="avatar" src="/example-person.jpg" alt="" />
      <span className="grow"><span className="name">Rahul Mane</span><span className="line2 num">98150 00001</span></span>
    </div></div>
    <section className="verdict locked" aria-label="Status">
      <p className="big"><Icon name="lock" />Locked by 2 lathis</p><p>Call them before you give material.</p>
    </section>
  </>
);

export function SignIn() {
  const { signInWithGoogle } = useSession();
  const wide = useWide();
  // "Use another Google account" lands here: go straight to Google's account picker.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('pick') !== 'google') return;
    window.history.replaceState(null, '', '/sign-in');
    signInWithGoogle(true);
  }, [signInWithGoogle]);
  // Google takes a moment to open on a phone: the button says so, and comes back if Back returns here from Google
  const [going, setGoing] = useState(false);
  useEffect(() => {
    const back = (e: PageTransitionEvent) => { if (e.persisted) setGoing(false); };
    addEventListener('pageshow', back);
    return () => removeEventListener('pageshow', back);
  }, []);
  const google = <button className="btn secondary block" disabled={going} onClick={() => { setGoing(true); signInWithGoogle().catch(() => setGoing(false)); }}>
    {going ? 'Opening Google…' : <><GoogleG />Continue with Google</>}</button>;
  const staff = <Link className="btn text" to="/staff">Sign in as staff</Link>;
  const legal = <p className="fine"><Link to="/privacy">Privacy policy</Link> · <Link to="/terms">Terms</Link></p>;
  if (wide) {
    return (
      <main className="signin-pc">
        <section className="words">
          <Mark />
          <div className="stack g16"><h1 className="pc-title" style={{ fontSize: 32 }}>Check a customer before you give material</h1>
            <p className="lead" style={{ maxWidth: '34em' }}>One shared record of customers who did not pay, kept by lathis together.</p></div>
          <div className="stack g12" style={{ maxWidth: 360 }}>{google}{staff}<Dev />{legal}</div>
        </section>
        <section className="example" aria-label="What a check looks like"><Example /></section>
      </main>
    );
  }
  return (
    <SoloFrame top={<BrandBar />} dock={<>{google}{staff}<Dev /></>}>
      <h1 className="title">Check a customer before you give material</h1>
      <p className="lead">One shared record of customers who did not pay, kept by lathis together.</p>
      <figure className="stack" aria-label="What a check looks like"><Example /></figure>
      {legal}
    </SoloFrame>
  );
}

// Google sends the browser back here; supabase-js swaps the code for a session, then on to the right page.
export function AuthCallback() {
  const s = useSession();
  const params = new URLSearchParams(window.location.search + '&' + window.location.hash.slice(1));
  // Fixed words only: text from the address is never shown (anyone can put any text in a link).
  const failed = params.has('error') || params.has('error_description');
  if (failed) {
    const cancelled = params.get('error') === 'access_denied';
    return (
      <SoloFrame top={<BrandBar />}>
        <div className="empty"><Icon name="alert" size={24} /><p><b>Sign-in didn't finish</b></p>
          <p className="sub">{cancelled ? 'Google sign-in was cancelled.' : 'Google or Saakh could not finish it. Try again.'}</p>
          <Link className="btn secondary" to="/sign-in">Try again</Link></div>
      </SoloFrame>
    );
  }
  if (!s.ready) return <Wait />;
  return <Navigate to={routeFor(s)} replace />;
}

export function Start() {
  const { email, signOut } = useSession();
  // Leaves this Google account in this tab, then the sign-in page opens Google's account picker.
  const other = () => signOut('/sign-in?pick=google');
  return (
    <SoloFrame compact top={<BrandBar />}>
      <div className="stack"><h1 className="title">Welcome to Saakh</h1>{email && <p className="sub">Signed in as {email}</p>}</div>
      <div className="list">
        <Link className="row" to="/register"><Icon name="lathi" size={24} /><span className="grow"><span className="name">I own a lathi</span>
          <span className="line2 wrap">Register it. Saakh approves it after a call.</span></span><Icon name="chev" /></Link>
        <Link className="row" to="/join"><Icon name="users" size={24} /><span className="grow"><span className="name">I work at a lathi</span>
          <span className="line2 wrap">Join with the 6-digit code from your owner.</span></span><Icon name="chev" /></Link>
      </div>
      <button className="btn text" style={{ alignSelf: 'flex-start' }} onClick={other}>Use another Google account</button>
    </SoloFrame>
  );
}

type Errors = Partial<Record<'owner' | 'lathi' | 'phone' | 'place' | 'rules' | 'form', string>>;

export function Register() {
  const { settings, refresh } = useSession();
  const navigate = useNavigate();
  const [owner, setOwner] = useState('');
  const [lathi, setLathi] = useState('');
  const [phone, setPhone] = useState('');
  const [place, setPlace] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [sending, setSending] = useState(false);
  // An error shows only after Send; editing that field clears it.
  const edit = (k: keyof Errors, set: (v: string) => void) => (v: string) => {
    set(v);
    setErrors(e => ({ ...e, [k]: undefined, form: undefined }));
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const found: Errors = {};
    if (!validName(owner)) found.owner = 'Enter your name.';
    if (!validName(lathi)) found.lathi = "Enter the lathi's name.";
    if (!validPhone(phone)) found.phone = 'Enter a 10-digit mobile number.';
    if (!validName(place)) found.place = 'Enter the city or area.';
    if (!agreed) found.rules = 'Tick to agree to the terms and the Saakh rules.';
    setErrors(found);
    if (Object.keys(found).length) { focusFirstError(); return; }
    setSending(true);
    try {
      await call('register_firm', {
        p_firm_name: cleanName(lathi), p_owner_name: cleanName(owner), p_phone: normPhone(phone),
        p_location: cleanName(place), p_terms_version: settings.terms_version ?? 1,
      });
      await refresh();
      navigate('/waiting', { replace: true });
    } catch (err) {
      const x = explain(err);
      setErrors(x.field === 'phone' ? { phone: x.message } : { form: x.message });
      setSending(false);
    }
  };

  return (
    <form onSubmit={send} noValidate>
      <SoloFrame compact top={<TopBar title="Register your lathi" back="/start" />}
        dock={<>{errors.form && <p className="err" role="alert"><Icon name="alert" size={16} />{errors.form}</p>}
          <button className="btn primary block" disabled={sending}>{sending ? 'Sending…' : 'Send for approval'}</button></>}>
        <div className="fieldset">
          <Field label="Your name" value={owner} onChange={edit('owner', setOwner)} error={errors.owner} placeholder="e.g. Ramesh Patil" autoComplete="name" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
          <Field label="Lathi name" value={lathi} onChange={edit('lathi', setLathi)} error={errors.lathi} placeholder="e.g. Shree Ganesh Scaffolding" autoComplete="organization" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
          <Field label="Mobile number" value={phone} onChange={edit('phone', setPhone)} error={errors.phone} pre="+91" kind="phone" placeholder="9822041187" autoComplete="tel-national" />
          <Field label="City or area" value={place} onChange={edit('place', setPlace)} error={errors.place} placeholder="e.g. Hadapsar, Pune" autoComplete="address-level2" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
        </div>
        <section className="fieldset" aria-labelledby="rules-h">
          <h2 id="rules-h">Saakh rules</h2>
          <ol className="rules"><li>Lock only a customer who really owes your lathi.</li><li>Unlock them as soon as they pay back.</li><li>Tell customers at hire time that they may be added.</li></ol>
          <label className={`check${errors.rules ? ' bad' : ''}`}>
            <input type="checkbox" checked={agreed} onChange={e => { setAgreed(e.target.checked); setErrors(x => ({ ...x, rules: undefined })); }} aria-invalid={errors.rules ? true : undefined} aria-describedby={errors.rules ? 'rules-e' : undefined} />
            <span className="box"><Icon name="check" size={16} /></span>I agree to the terms and the Saakh rules
          </label>
          {errors.rules && <p className="err" id="rules-e"><Icon name="alert" size={16} />{errors.rules}</p>}
          {/* Outside the label, so tapping a link doesn't change the tick; a new tab keeps what was typed here. */}
          <p className="fine"><Link to="/terms" target="_blank">Terms</Link> · <Link to="/rules" target="_blank">Saakh rules</Link> · <Link to="/privacy" target="_blank">Privacy policy</Link></p>
        </section>
      </SoloFrame>
    </form>
  );
}
