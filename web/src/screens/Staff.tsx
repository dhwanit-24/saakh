import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useSession } from '../lib/session';
import { call } from '../lib/supabase';
import { explain } from '../lib/errors';
import { CheckError, useTurnstile } from '../lib/turnstile';
import { cleanName, normPhone, validName, validPhone } from '../lib/phone';
import { Icon } from '../ui/Icon';
import { SoloFrame, TopBar } from '../ui/Frames';
import { Field, focusFirstError } from '../ui/Field';
import { Wait } from './Status';
import { CodeBoxes, emptyCode } from '../ui/CodeBoxes';

// ---------------------------------------------------------------------------------------------
// Staff without Google: mobile + the owner's PIN, then the owner approves this phone.
// ---------------------------------------------------------------------------------------------

type Request = { state: 'waiting' | 'expired'; name: string; lathi: string; owner_name: string; number: number } | null;

const PIN_ANSWERS: Record<string, string> = {
  wrong: 'Wrong mobile number or PIN.',
  locked: 'Too many wrong PINs for this mobile. Try again in 30 minutes, or ask your owner for a new PIN.',
  too_many: 'Too many tries from this phone. Wait 10 minutes, then try again.',
  busy: 'Staff sign-in is busy right now. Try again in 10 minutes.',
};

export function StaffSignIn() {
  const { signedIn, device, signInAsDevice, refresh, signOut, dropSession } = useSession();
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState(emptyCode());
  const [errors, setErrors] = useState<{ phone?: string; pin?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const [request, setRequest] = useState<Request>(null);
  const [checked, setChecked] = useState(() => !(signedIn && device)); // nothing to ask: the form shows at once
  const { box, getToken, reset, problem } = useTurnstile();

  // A phone that already asked: show the waiting state.
  useEffect(() => {
    let gone = false;
    (async () => {
      if (signedIn && device) { try { const r = await call<Request>('my_staff_request'); if (!gone) setRequest(r); } catch { /* shown as the form */ } }
      if (!gone) setChecked(true);
    })();
    return () => { gone = true; };
  }, [signedIn, device]);

  // While waiting, ask every 4 seconds. The request disappears once the owner answers: approved, this phone
  // is staff and the page moves to Home by itself; "Not them", it stays out.
  const waiting = request?.state === 'waiting';
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(async () => {
      try {
        const r = await call<Request>('my_staff_request');
        if (r) { if (r.state !== 'waiting') setRequest(r); return; }
        await refresh();
        setRequest(null);
        setErrors({ form: 'Your request ended: your owner turned it down, or your PIN was used on another phone. Talk to your owner.' });
      } catch { /* a network blip: the next check tries again */ }
    }, 4000);
    return () => clearInterval(t);
  }, [waiting, refresh]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const found: typeof errors = {};
    if (!validPhone(phone)) found.phone = 'Enter your 10-digit mobile number.';
    if (pin.join('').length !== 6) found.pin = 'Enter the 6-digit PIN from your owner.';
    setErrors(found);
    if (Object.keys(found).length) { focusFirstError(); return; }
    setBusy(true);
    // A new phone session needs the bot check's token. It works once, so the widget is reset after every
    // try and a second session waits for a new one.
    const freshSession = async () => {
      const token = await getToken();
      try { await signInAsDevice(token); } finally { reset(); }
    };
    try {
      if (!(signedIn && device)) await freshSession();
      const args = { p_phone: normPhone(phone), p_pin: pin.join('') };
      let answer: string;
      try { answer = await call<string>('staff_sign_in', args); }
      catch (err) {
        // A phone that was signed out by a newer one still holds an old session: start a fresh one, try once more.
        if (!/saakh:not_allowed/.test(String((err as { message?: string })?.message))) throw err;
        await dropSession();
        await freshSession();
        answer = await call<string>('staff_sign_in', args);
      }
      if (answer === 'waiting') { setRequest(await call<Request>('my_staff_request')); setPin(emptyCode()); }
      else {
        // A wrong PIN empties the boxes and puts the cursor back in the first one, ready to type again.
        setErrors({ form: PIN_ANSWERS[answer] ?? 'Something went wrong. Try again.' });
        setPin(emptyCode());
        document.querySelector<HTMLInputElement>('[aria-label="Digit 1"]')?.focus();
      }
    } catch (err) {
      const msg = String((err as { message?: string })?.message ?? '');
      setErrors({ form: err instanceof CheckError ? err.message
        : /anonymous/i.test(msg) ? 'Staff sign-in is switched off right now. Ask Saakh.' : explain(err).message });
    }
    setBusy(false);
  };

  const cancel = () => signOut();

  if (!checked) return <Wait />;
  // The bot check's own trouble (switched off, no script, failed) shows at once, not only after Sign in.
  const formError = errors.form ?? problem;

  if (request?.state === 'waiting') {
    return (
      <SoloFrame compact top={<TopBar title="Sign in as staff" />} dock={<button className="btn text" onClick={cancel}>Cancel</button>}>
        <div className="stack"><h2 className="title">Ask {request.owner_name.split(' ')[0]} to approve</h2>
          <p className="lead">{request.lathi}. Your owner sees your request on Saakh. This page opens by itself once they approve.</p></div>
        <section className="panel pad stack g12" aria-label="Your number"><span className="sub">Tell {request.owner_name.split(' ')[0]} this number</span>
          <span className="figure-code">{request.number}</span></section>
        <ol className="steps" aria-label="Steps to start">
          <li className="done"><span className="st"><Icon name="check" size={16} /></span><span><b>Mobile and PIN are right</b></span></li>
          <li className="now"><span className="st" /><span><b>{request.owner_name} approves this phone</b></span></li>
          <li className="next"><span className="st" /><span><b>You start checking customers</b></span></li>
        </ol>
      </SoloFrame>
    );
  }

  return (
    <form onSubmit={send} noValidate>
      <SoloFrame compact top={<TopBar title="Sign in as staff" back="/sign-in" />}
        dock={<>{formError && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{formError}</span></p>}
          <button className="btn primary block" disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button></>}>
        {request?.state === 'expired' && !formError && <p className="notice info"><Icon name="info" size={16} /><span>Your last request ran out. Sign in again.</span></p>}
        <div className="fieldset">
          <Field label="Your mobile number" value={phone} onChange={v => { setPhone(v); setErrors(x => ({ ...x, phone: undefined, form: undefined })); }}
            error={errors.phone} pre="+91" kind="phone" autoComplete="tel-national" placeholder="9876543210" />
          <div className="field"><label className="lb" id="pin-l" htmlFor="pin-1">PIN from your owner</label>
            <CodeBoxes label="6-digit PIN" value={pin} onChange={v => { setPin(v); setErrors(x => ({ ...x, pin: undefined, form: undefined })); }}
              bad={Boolean(errors.pin)} describedBy={errors.pin ? 'pin-e' : undefined} firstId="pin-1" />
            {errors.pin && <p className="err" id="pin-e"><Icon name="alert" size={16} />{errors.pin}</p>}</div>
          <div ref={box} />
        </div>
      </SoloFrame>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------
// Staff with Google: the owner's 6-digit join code (designs 4 and 5). The code is the approval.
// ---------------------------------------------------------------------------------------------

export function Join() {
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [code, setCode] = useState(emptyCode());
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<{ code?: 'bad' | string; name?: string; phone?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const found: typeof errors = {};
    if (code.join('').length !== 6) found.code = 'Enter the 6-digit code from your owner.';
    if (!validName(name)) found.name = 'Enter your name.';
    if (!validPhone(phone)) found.phone = 'Enter a 10-digit mobile number.';
    setErrors(found);
    if (Object.keys(found).length) { focusFirstError(); return; }
    setBusy(true);
    try {
      const answer = await call<string>('join_as_staff', { p_code: code.join(''), p_name: cleanName(name), p_phone: normPhone(phone) });
      if (answer === 'ok') { await refresh(); navigate('/home', { replace: true }); return; }
      setErrors(answer === 'bad_code' ? { code: 'bad' }
        : { form: answer === 'too_many_attempts' ? 'Too many wrong codes. Wait 10 minutes, then try again.'
          : answer === 'firm_inactive' ? "This lathi can't add staff right now. Ask your owner."
          : answer === 'staff_full' ? 'This lathi already has 5 staff. Ask your owner.' : 'Something went wrong. Try again.' });
    } catch (err) {
      const x = explain(err);
      setErrors(x.field === 'phone' ? { phone: x.message } : { form: x.message });
    }
    setBusy(false);
  };

  const codeError = errors.code === 'bad'
    ? <p className="err" role="alert" id="code-e"><Icon name="alert" size={16} /><span>That code is wrong or has run out. Ask your owner for a new one.<br /><span style={{ fontWeight: 500 }}>After 5 wrong tries, wait 10 minutes.</span></span></p>
    : errors.code ? <p className="err" id="code-e"><Icon name="alert" size={16} />{errors.code}</p> : null;

  return (
    <form onSubmit={send} noValidate>
      <SoloFrame compact top={<TopBar title="Join a lathi" back="/start" />}
        dock={<>{errors.form && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{errors.form}</span></p>}
          <button className="btn primary block" disabled={busy}>{busy ? 'Joining…' : 'Join'}</button></>}>
        <div className="fieldset">
          <div className="field"><label className="lb" htmlFor="code-1">Code from your owner</label>
            <CodeBoxes label="6-digit code" value={code} onChange={v => { setCode(v); setErrors(x => ({ ...x, code: undefined, form: undefined })); }}
              bad={Boolean(errors.code)} describedBy={errors.code ? 'code-e' : undefined} firstId="code-1" />
            {codeError}</div>
          <Field label="Your name" value={name} onChange={v => { setName(v); setErrors(x => ({ ...x, name: undefined })); }} error={errors.name} autoComplete="name" placeholder="e.g. Sunil Kadam" autoCapitalize="words" spellCheck={false} autoCorrect="off" />
          <Field label="Your mobile number" value={phone} onChange={v => { setPhone(v); setErrors(x => ({ ...x, phone: undefined })); }} error={errors.phone}
            pre="+91" kind="phone" autoComplete="tel-national" placeholder="9876543210" />
        </div>
      </SoloFrame>
    </form>
  );
}
