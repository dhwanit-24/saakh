import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { useTurnstile } from '../lib/turnstile';

// Test logins on the TEST project only (@saakh.test). This file is loaded only by `npm run dev`;
// the real build doesn't contain it, and the live project has email sign-in switched off.
export default function DevSignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const { box, getToken, reset } = useTurnstile();

  const go = async (e: FormEvent) => {
    e.preventDefault();
    setMsg('');
    let captchaToken: string;
    try { captchaToken = await getToken(); }
    catch (err) { setMsg((err as Error).message); return; }
    const { error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken } });
    reset();
    if (error) setMsg(error.message);
  };

  return (
    <form className="devbox" onSubmit={go} aria-label="Test sign-in">
      <span className="meta"><b>Test sign-in</b> (only on this PC)</span>
      <div className="hrow">
        <input className="input" style={{ flex: 1, minWidth: 160 }} aria-label="Test email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" />
        <input className="input" style={{ flex: 1, minWidth: 160 }} aria-label="Test password" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />
        <button className="btn secondary small">Sign in</button>
      </div>
      <div ref={box} />
      {msg && <p className="err" role="alert">{msg}</p>}
    </form>
  );
}
