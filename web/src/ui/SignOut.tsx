import { useState, type CSSProperties, type ReactNode } from 'react';
import { useSession } from '../lib/session';
import { othersHere, signOutOthers } from '../lib/supabase';
import { explain } from '../lib/errors';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

// Every "Sign out" asks first. Signing out affects only this tab, unless the account is open in another tab too:
// then the person picks all tabs (a shared phone: nobody can carry on as them) or only this one.
export function SignOutButton({ className = 'btn text', style, children = 'Sign out' }: { className?: string; style?: CSSProperties; children?: ReactNode }) {
  const { signOut, device } = useSession();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<'' | 'all' | 'one'>('');
  const [others, setOthers] = useState(false);
  // Known before the popup opens, so its buttons never change under the keyboard focus.
  const open = async () => { setOthers(await othersHere().catch(() => false)); setAsking(true); };
  const go = (everyTab: boolean) => { setBusy(everyTab ? 'all' : 'one'); signOut(undefined, everyTab); };
  return (
    <>
      <button type="button" className={className} style={style} onClick={open}>{children}</button>
      {asking && (
        <Dialog title="Sign out?" onClose={() => setAsking(false)}>
          {others && <p className="lead">Saakh is also open in another tab with your account.</p>}
          {device && <p className="lead">To sign in again you need your mobile, your PIN and your owner's approval.</p>}
          {others ? <>
            <button type="button" className="btn primary block" disabled={!!busy} onClick={() => go(true)}>
              {busy === 'all' ? 'Signing out…' : 'Sign out of all tabs'}</button>
            <button type="button" className="btn secondary block" disabled={!!busy} onClick={() => go(false)}>
              {busy === 'one' ? 'Signing out…' : 'Sign out of this tab only'}</button>
          </> : <button type="button" className="btn primary block" disabled={!!busy} onClick={() => go(false)}>
            {busy ? 'Signing out…' : 'Sign out'}</button>}
          <button type="button" className="btn text" onClick={() => setAsking(false)}>Cancel</button>
        </Dialog>
      )}
    </>
  );
}

// A lost or stolen phone, or a shared computer left signed in: every other device with this account is signed out
// at once; this one stays signed in.
export function SignOutOthersButton({ className = 'btn text', style, children = 'Sign out other devices' }: { className?: string; style?: CSSProperties; children?: ReactNode }) {
  const [asking, setAsking] = useState(false);
  const [state, setState] = useState<'' | 'busy' | 'done'>('');
  const [error, setError] = useState('');
  const close = () => { setAsking(false); setState(''); setError(''); };
  const go = async () => {
    setState('busy'); setError('');
    try { await signOutOthers(); setState('done'); } catch (e) { setError(explain(e).message); setState(''); }
  };
  return (
    <>
      <button type="button" className={className} style={style} onClick={() => setAsking(true)}>{children}</button>
      {asking && (
        <Dialog title={state === 'done' ? 'Other devices signed out' : 'Sign out other devices?'} onClose={close}>
          <p className="lead" role="status">{state === 'done' ? 'Every other phone and computer with your account is signed out.'
            : 'Every other phone and computer with your account is signed out. You stay signed in here.'}</p>
          {/* Google signs a lost phone straight back in, so the next step is on Google's side */}
          {state === 'done' && <p className="sub">Lost or stolen phone? Also remove it from your Google account: Security, then Your devices.</p>}
          {error && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{error}</span></p>}
          {state === 'done' ? <button type="button" className="btn primary block" autoFocus onClick={close}>Done</button> : <>
            <button type="button" className="btn primary block" disabled={state === 'busy'} onClick={go}>
              {state === 'busy' ? 'Signing out…' : 'Sign out other devices'}</button>
            <button type="button" className="btn text" onClick={close}>Cancel</button></>}
        </Dialog>
      )}
    </>
  );
}
