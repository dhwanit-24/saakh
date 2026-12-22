import { useCallback, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { call } from '../../lib/supabase';
import { explain } from '../../lib/errors';
import { showPhone } from '../../lib/phone';
import { addYears, showDate, todayIST } from '../../lib/dates';
import { STAFF_MAX } from '../../lib/staff';
import { Icon } from '../../ui/Icon';
import { useWide } from '../../ui/Frames';
import { Dialog } from '../../ui/Dialog';
import { Field } from '../../ui/Field';
import { DatePick } from '../../ui/DatePick';
import { AdminFrame, LoadFailed, recount, useAdminList, useToast } from './Admin';
import { shownStatus, type Shown } from '../../lib/admin';

type Firm = {
  id: string; name: string; owner_name: string; location: string; phone: string; email: string | null;
  status: 'waiting' | 'active' | 'payment_due' | 'unpaid' | 'removed' | 'rejected';
  paid_until: string | null; created_at: string; staff: number; active_locks: number;
  pause_reason: string | null; pause_for_payment: boolean;
};
// Why a suspended lathi is paused, as its owner and staff are told.
const pausedWhy = (f: Firm) => (f.status !== 'unpaid' ? null : f.pause_for_payment ? 'Subscription expired' : f.pause_reason);
const TAG: Record<Shown, ReactNode> = {
  active: <span className="tag paid">Active</span>,
  payment_due: <span className="tag warn">Payment due</span>,
  ended: <span className="tag locked">Plan ended</span>,
  unpaid: <span className="tag locked">Suspended</span>,
  waiting: <span className="tag none">Waiting</span>,
  rejected: <span className="tag none">Rejected</span>,
};

type Doing = { kind: 'extend' | 'suspend' | 'open'; firm: Firm } | null;

export function AllLathis() {
  const wide = useWide();
  const { rows, failed, reload } = useAdminList<Firm[]>('admin_list_firms', { p_status: null });
  const [q, setQ] = useState('');
  const [doing, setDoing] = useState<Doing>(null);
  const toast = useToast();
  const close = useCallback(() => setDoing(null), []);
  const done = (msg: string) => { setDoing(null); toast.show(msg); reload(); recount(); };

  const text = q.trim().toLowerCase();
  const digits = text.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''); // "+91 98111 00001" finds the lathi too
  const list = (rows ?? []).filter(f => !text || [f.name, f.owner_name, f.location].some(x => x.toLowerCase().includes(text)) || (digits.length >= 3 && f.phone.includes(digits)));
  const count = (s: Shown) => (rows ?? []).filter(f => shownStatus(f) === s).length;
  const sub = rows ? `${rows.length === 1 ? '1 lathi' : `${rows.length} lathis`} · ${count('active')} active, ${count('payment_due')} payment due, ${count('ended') + count('unpaid')} blocked, ${count('waiting')} waiting.` : failed ? '' : 'Loading…';

  const actions = (f: Firm, small: boolean) => {
    const s = shownStatus(f);
    const cls = small ? ' small' : '';
    if (s === 'waiting') return <Link className={`btn secondary${cls}`} to="/admin/pending">Review</Link>;
    return <>
      <button className={`btn secondary${cls}`} onClick={() => setDoing({ kind: 'extend', firm: f })}>{s === 'unpaid' || s === 'rejected' ? 'Restore' : 'Extend'}</button>
      {(s === 'active' || s === 'payment_due' || s === 'ended') && <button className={`btn danger${cls}`} onClick={() => setDoing({ kind: 'suspend', firm: f })}>Suspend</button>}
    </>;
  };

  const search = (
    <div className="toolbar"><label className="input"><Icon name="search" size={16} />
      <input maxLength={100} type="search" aria-label="Search lathis" placeholder="Lathi, owner or mobile" value={q} onChange={e => setQ(e.target.value)}
        enterKeyHint="search" autoComplete="off" spellCheck={false} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
      {wide && rows && <span className="meta">{list.length === 1 ? "1 lathi" : `${list.length} lathis`}</span>}</div>
  );

  let body;
  if (failed) body = <LoadFailed what="lathis" message={failed} retry={reload} />;
  else if (!rows) body = null;
  else if (!list.length) body = <div className="empty"><p><b>No lathi matches “{q}”</b></p></div>;
  else if (wide) {
    body = (
      <table className="tbl"><thead><tr><th>Lathi</th><th>Owner</th><th>Mobile</th><th>Status</th><th className="r">Paid until</th><th className="r">Staff</th><th className="r">Locks</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>{list.map(f => (
          <tr key={f.id}><td className="two"><b>{f.name}</b><span>{f.location}</span></td><td className="two">{f.owner_name}{f.email && <span>{f.email}</span>}</td>
            <td className="num">{showPhone(f.phone)}</td><td>{TAG[shownStatus(f)]}{pausedWhy(f) && <p className="why">{pausedWhy(f)}</p>}</td>
            <td className="r">{f.paid_until ? showDate(f.paid_until, todayIST(), true) : <span className="dim">—</span>}</td>
            <td className="r num">{f.staff} / {STAFF_MAX}</td><td className="r num">{f.active_locks}</td>
            <td className="acts">{actions(f, true)}</td></tr>))}
        </tbody></table>
    );
  } else {
    body = (
      <div className="list">{list.map(f => (
        <button type="button" className="row" key={f.id} onClick={() => setDoing({ kind: 'open', firm: f })}>
          <span className="grow"><span className="name">{f.name}</span><span className="line2 num wrap">{f.owner_name} · {f.paid_until ? `until ${showDate(f.paid_until)}` : 'not paid'}</span></span>
          {TAG[shownStatus(f)]}</button>))}
      </div>
    );
  }

  return (
    <AdminFrame title="All lathis" sub={sub}>
      {rows && search}
      {body}
      {doing?.kind === 'open' && (
        <Dialog title={doing.firm.name} onClose={close}>
          <dl className="kv"><div><dt>Owner</dt><dd>{doing.firm.owner_name}</dd></div><div><dt>Mobile</dt><dd>{showPhone(doing.firm.phone)}</dd></div>
            <div><dt>City or area</dt><dd>{doing.firm.location}</dd></div><div><dt>Status</dt><dd>{TAG[shownStatus(doing.firm)]}</dd></div>
            {pausedWhy(doing.firm) && <div><dt>Why</dt><dd>{pausedWhy(doing.firm)}</dd></div>}
            <div><dt>Paid until</dt><dd>{doing.firm.paid_until ? showDate(doing.firm.paid_until, todayIST(), true) : '—'}</dd></div>
            <div><dt>Staff</dt><dd>{doing.firm.staff} / {STAFF_MAX}</dd></div><div><dt>Active locks</dt><dd>{doing.firm.active_locks}</dd></div></dl>
          <div className="hrow"><a className="btn secondary" style={{ flex: 1 }} href={`tel:+91${doing.firm.phone}`}><Icon name="phone" />Call</a></div>
          <div className="lathi" style={{ padding: 0 }}><div className="actions">{actions(doing.firm, false)}</div></div>
          <button type="button" className="btn text" onClick={close}>Close</button>
        </Dialog>
      )}
      {doing?.kind === 'extend' && <Extend firm={doing.firm} onClose={close} onDone={msg => done(msg)} />}
      {doing?.kind === 'suspend' && <Suspend firm={doing.firm} onClose={close} onDone={() => done(`${doing.firm.name} suspended`)} />}
      {toast.el}
    </AdminFrame>
  );
}

// Set "paid until" (a year on from today or from the current date, whichever is later) and make the lathi active.
function Extend({ firm, onClose, onDone }: { firm: Firm; onClose: () => void; onDone: (msg: string) => void }) {
  const today = todayIST();
  const from = firm.paid_until && firm.paid_until > today ? firm.paid_until : today;
  const [until, setUntil] = useState(addYears(from, 1));
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(''); // the server's answer, shown above the button (not on the field)
  const [busy, setBusy] = useState(false);
  const restoring = firm.status === 'unpaid' || firm.status === 'rejected';
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (!until || until < today) return setError('Pick a date from today on.');
    setBusy(true); setFailed('');
    try {
      await call('admin_set_firm_status', { p_firm_id: firm.id, p_status: 'active', p_reason: null, p_paid_until: until });
      onDone(`${firm.name} paid until ${showDate(until, today, true)}`);
    } catch (err) { const x = explain(err); if (x.field) setError(x.message); else setFailed(x.message); setBusy(false); }
  };
  return (
    <Dialog title={`${restoring ? 'Restore' : 'Extend'} ${firm.name}`} onClose={onClose}>
      <form className="stack g16" onSubmit={go} noValidate>
        <p className="sub" style={{ marginTop: -8 }}>Paid until now: {firm.paid_until ? showDate(firm.paid_until, today, true) : 'not set'}</p>
        <DatePick label="Paid until" min={today} yearFrom={from} value={until} onChange={v => { setUntil(v); setError(''); }} error={error} />
{failed && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{failed}</span></p>}
        <button className="btn primary block" disabled={busy}><Icon name="check" />{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn text" onClick={onClose}>Cancel</button>
      </form>
    </Dialog>
  );
}

// Block a lathi by hand (status "unpaid"), even before its date.
// Its owner and staff see why: "Subscription expired" asks them to pay; any other reason asks them to contact Saakh.
function Suspend({ firm, onClose, onDone }: { firm: Firm; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [forPay, setForPay] = useState(false);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(''); // the server's answer, shown above the button (not on the field)
  const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (!forPay && !reason.trim()) return setError('Write why, or tick “Subscription expired”.');
    setBusy(true); setFailed('');
    try {
      await call('admin_set_firm_status', { p_firm_id: firm.id, p_status: 'unpaid', p_reason: reason.trim() || null, p_paid_until: null, p_for_payment: forPay });
      onDone();
    } catch (err) { const x = explain(err); if (x.field) setError(x.message); else setFailed(x.message); setBusy(false); }
  };
  return (
    <Dialog title={`Suspend ${firm.name}?`} onClose={onClose}>
      <form className="stack g16" onSubmit={go} noValidate>
        <p className="lead">Its owner and staff can't check or lock until you restore it, and they see why. Its locks stay visible to other lathis.</p>
        <label className="check"><input type="checkbox" checked={forPay} onChange={e => { setForPay(e.target.checked); setError(''); }} />
          <span className="box"><Icon name="check" size={16} /></span>Subscription expired</label>
        <Field label="Reason" area max={300} value={reason} onChange={v => { setReason(v); setError(''); }} error={error} />
{failed && <p className="err" role="alert"><Icon name="alert" size={16} /><span>{failed}</span></p>}
        <button className="btn danger block" disabled={busy}>{busy ? 'Suspending…' : 'Suspend'}</button>
        <button type="button" className="btn text" onClick={onClose}>Cancel</button>
      </form>
    </Dialog>
  );
}
