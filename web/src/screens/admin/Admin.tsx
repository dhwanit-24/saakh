import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { NavLink } from 'react-router';
import { call } from '../../lib/supabase';
import { explain } from '../../lib/errors';
import { showPhone } from '../../lib/phone';
import { addYears, showDate, todayIST } from '../../lib/dates';
import { Icon } from '../../ui/Icon';
import { Mark, useWide } from '../../ui/Frames';
import { Dialog, Toast } from '../../ui/Dialog';
import { SignOutButton, SignOutOthersButton } from '../../ui/SignOut';
import { Field } from '../../ui/Field';
import { DatePick } from '../../ui/DatePick';

// The admin's seven pages (designs 40–53). Pending lathis and Problems show a count in the menu.
const NAV = [
  ['Pending lathis', 'inbox', '/admin/pending'], ['All lathis', 'lathi', '/admin/lathis'], ['Records', 'search', '/admin/records'],
  ['Users', 'users', '/admin/users'], ['Activity log', 'log', '/admin/activity'], ['Problems', 'alert', '/admin/problems'],
  ['Settings', 'settings', '/admin/settings'],
] as const;

// Pages that change a count (approving a lathi) ask the menu to count again.
export const recount = () => window.dispatchEvent(new Event('saakh:admin-counts'));

function useCounts() {
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    let gone = false;
    const load = () => Promise.all([call<unknown[]>('admin_list_firms', { p_status: 'waiting' }), call<unknown[]>('admin_problems')])
      .then(([w, p]) => { if (!gone) setCounts({ '/admin/pending': w.length, '/admin/problems': p.length }); })
      .catch(() => {});
    load();
    window.addEventListener('saakh:admin-counts', load);
    return () => { gone = true; window.removeEventListener('saakh:admin-counts', load); };
  }, []);
  return counts;
}

function NavItems({ counts }: { counts: Record<string, number> }) {
  return <>{NAV.map(([n, i, to]) => <NavLink key={to} to={to}><Icon name={i} size={16} />{n}{counts[to] > 0 && <span className="n">{counts[to]}</span>}</NavLink>)}</>;
}

export function AdminFrame({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  const wide = useWide();
  const counts = useCounts();
  const [menu, setMenu] = useState(false);
  if (wide) {
    return (
      <div className="admin">
        <nav className="side" aria-label="Admin"><Mark /><p className="scope">Admin · all lathis</p><NavItems counts={counts} />
          <div className="foot">Signed in as admin<br /><SignOutButton className="btn text small signout" style={{ marginLeft: -12 }} />
            <br /><SignOutOthersButton className="btn text small signout" style={{ marginLeft: -12 }} /></div></nav>
        <main className="admin-canvas">
          <div className="title-row"><div><h1 className="pc-title">{title}</h1>{sub && <p className="sub">{sub}</p>}</div></div>
          {children}
        </main>
      </div>
    );
  }
  return (
    <div className="app">
      <header className="topbar back"><button className="iconbtn" aria-label="Open the admin menu" onClick={() => setMenu(true)}><Icon name="menu" /></button>
        <h1>{title}</h1><div className="end"><span className="role">Admin</span></div></header>
      <main className="main">{sub && <p className="sub">{sub}</p>}{children}</main>
      {menu && <Dialog title="Admin" onClose={() => setMenu(false)}>
        <nav className="side" aria-label="Admin" onClick={() => setMenu(false)}><NavItems counts={counts} /></nav>
        <SignOutButton style={{ alignSelf: 'flex-start' }} />
        <SignOutOthersButton style={{ alignSelf: 'flex-start' }} />
      </Dialog>}
    </div>
  );
}

// Loads one admin list; a failure shows plainly with Try again.
export function useAdminList<T>(fn: string, args?: Record<string, unknown>) {
  const [rows, setRows] = useState<T | null>(null);
  const [failed, setFailed] = useState('');
  const key = JSON.stringify(args ?? null);
  const load = useCallback(async () => {
    setFailed('');
    try { setRows(await call<T>(fn, key === 'null' ? undefined : JSON.parse(key))); }
    catch (e) { setFailed(explain(e).message); }
  }, [fn, key]);
  useEffect(() => { load(); }, [load]);
  return { rows, failed, reload: load };
}

export const LoadFailed = ({ what, message, retry }: { what: string; message: string; retry: () => void }) => (
  <div className="empty"><Icon name="alert" size={24} /><p><b>Couldn't load {what}</b></p><p className="sub">{message}</p>
    <button className="btn secondary" onClick={retry}><Icon name="refresh" size={16} />Try again</button></div>
);

export function useToast() {
  const [toast, setToast] = useState('');
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);
  return { show: setToast, el: toast ? <Toast><Icon name="check" size={16} />{toast}</Toast> : null };
}

export type Lathi = { id: string; name: string; owner_name: string; location: string; phone: string; created_at: string; email: string | null };
type Doing = { kind: 'approve' | 'reject'; lathi: Lathi } | null;

export function Pending() {
  const wide = useWide();
  const { rows, failed, reload } = useAdminList<Lathi[]>('admin_list_firms', { p_status: 'waiting' });
  const [doing, setDoing] = useState<Doing>(null);
  const toast = useToast();

  const done = (msg: string) => { setDoing(null); toast.show(msg); reload(); recount(); };
  const n = rows?.length ?? 0;
  const sub = rows === null && !failed ? 'Loading…' : n ? `${n} waiting. Call each owner, take the first payment, then approve.` : '';
  const close = useCallback(() => setDoing(null), []);

  let body: ReactNode = null;
  if (failed) {
    body = <LoadFailed what="pending lathis" message={failed} retry={reload} />;
  } else if (rows && n === 0) {
    body = <div className="empty"><p><b>No lathis waiting</b></p></div>;
  } else if (rows && wide) {
    body = (
      <table className="tbl"><thead><tr><th>Lathi</th><th>Owner</th><th>Mobile</th><th className="r">Registered</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>{rows.map(l => (
          <tr key={l.id}><td className="two"><b>{l.name}</b><span>{l.location}</span></td><td>{l.owner_name}</td><td className="num">{showPhone(l.phone)}</td>
            <td className="r">{showDate(l.created_at)}</td>
            <td className="acts"><button className="btn secondary small" onClick={() => setDoing({ kind: 'approve', lathi: l })}><Icon name="check" size={16} />Approve</button>
              <button className="btn text small" onClick={() => setDoing({ kind: 'reject', lathi: l })}>Reject</button></td></tr>))}
        </tbody></table>
    );
  } else if (rows) {
    body = (
      <div className="list">{rows.map(l => (
        <div className="lathi" key={l.id}><div className="top"><b>{l.name}</b><span className="num">{showDate(l.created_at)}</span></div>
          <p className="sub num">{l.owner_name} · {showPhone(l.phone)} · {l.location}</p>
          <div className="actions"><button className="btn secondary" onClick={() => setDoing({ kind: 'approve', lathi: l })}><Icon name="check" size={16} />Approve</button>
            <button className="btn text" onClick={() => setDoing({ kind: 'reject', lathi: l })}>Reject</button></div></div>))}
      </div>
    );
  }

  return (
    <AdminFrame title="Pending lathis" sub={sub}>
      {body}
      {doing?.kind === 'approve' && <Approve lathi={doing.lathi} onClose={close} onDone={() => done(`${doing.lathi.name} approved`)} />}
      {doing?.kind === 'reject' && <Reject lathi={doing.lathi} onClose={close} onDone={() => done(`${doing.lathi.name} rejected`)} />}
      {toast.el}
    </AdminFrame>
  );
}

const Who = ({ l }: { l: Lathi }) => (
  <dl className="kv"><div><dt>Owner</dt><dd>{l.owner_name}</dd></div><div><dt>Mobile</dt><dd>{showPhone(l.phone)}</dd></div><div><dt>City or area</dt><dd>{l.location}</dd></div></dl>
);

export function Approve({ lathi, onClose, onDone }: { lathi: Lathi; onClose: () => void; onDone: () => void }) {
  const today = todayIST();
  const [until, setUntil] = useState(addYears(today, 1));
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(''); // the server's answer, shown above the button (not on the field)
  const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (!until || until < today) return setError('Pick a date from today on.');
    setBusy(true);
    setFailed('');
    try { await call('admin_set_firm_status', { p_firm_id: lathi.id, p_status: 'active', p_reason: null, p_paid_until: until }); onDone(); }
    catch (err) { const x = explain(err); if (x.field) setError(x.message); else setFailed(x.message); setBusy(false); }
  };
  return (
    <Dialog title={`Approve ${lathi.name}?`} onClose={onClose}>
      <form className="stack g16" onSubmit={go} noValidate>
        <Who l={lathi} />
        <DatePick label="Paid until" min={today} yearFrom={today} value={until} onChange={v => { setUntil(v); setError(''); }} error={error} />
{failed && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{failed}</span></p>}
        <button className="btn primary block" disabled={busy}><Icon name="check" />{busy ? 'Approving…' : 'Approve'}</button>
        <button type="button" className="btn text" onClick={onClose}>Cancel</button>
      </form>
    </Dialog>
  );
}

function Reject({ lathi, onClose, onDone }: { lathi: Lathi; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(''); // the server's answer, shown above the button (not on the field)
  const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return setError('Write why, so the owner knows.');
    setBusy(true);
    setFailed('');
    try { await call('admin_set_firm_status', { p_firm_id: lathi.id, p_status: 'rejected', p_reason: reason.trim(), p_paid_until: null }); onDone(); }
    catch (err) { const x = explain(err); if (x.field) setError(x.message); else setFailed(x.message); setBusy(false); }
  };
  return (
    <Dialog title={`Reject ${lathi.name}?`} onClose={onClose}>
      <form className="stack g16" onSubmit={go} noValidate>
        <Who l={lathi} />
        <Field label="Reason" area max={300} value={reason} onChange={v => { setReason(v); setError(''); }} error={error} />
{failed && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{failed}</span></p>}
        <button className="btn danger block" disabled={busy}>{busy ? 'Rejecting…' : 'Reject'}</button>
        <button type="button" className="btn text" onClick={onClose}>Cancel</button>
      </form>
    </Dialog>
  );
}
