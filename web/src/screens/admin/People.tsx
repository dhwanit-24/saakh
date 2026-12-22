import { useCallback, useState } from 'react';
import { call } from '../../lib/supabase';
import { showPhone } from '../../lib/phone';
import { showDate, todayIST } from '../../lib/dates';
import { useWide } from '../../ui/Frames';
import { Icon } from '../../ui/Icon';
import { AdminFrame, LoadFailed, useAdminList, useToast } from './Admin';
import { Reasoned } from './Records';
import { eventWords, type AdminEvent as Event } from '../../lib/admin';

type User = { id: string; name: string; email: string | null; phone: string | null; kind: 'master' | 'staff' | 'admin'; firm: string | null; created_at: string; pin: boolean };
const ROLE = { master: 'Owner', staff: 'Staff', admin: 'Admin' };
const role = (u: User) => (u.kind === 'staff' && u.pin ? 'Staff · PIN' : ROLE[u.kind]);
const contact = (u: User) => u.email ?? (u.phone ? showPhone(u.phone) : '');

// Everyone signed in to Saakh (designs 43, 50). Only staff can be removed here; an owner goes with their lathi.
export function Users() {
  const wide = useWide();
  const { rows, failed, reload } = useAdminList<User[]>('admin_list_users');
  const [q, setQ] = useState('');
  const [removing, setRemoving] = useState<User | null>(null);
  const [ending, setEnding] = useState<User | null>(null);
  const toast = useToast();
  const close = useCallback(() => { setRemoving(null); setEnding(null); }, []);

  const text = q.trim().toLowerCase();
  const digits = text.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''); // "98111 00011" or "+91…" finds the mobile too
  const list = (rows ?? []).filter(u => !text || [u.name, u.email ?? '', u.firm ?? '', u.phone ?? ''].some(x => x.toLowerCase().includes(text))
    || (digits.length >= 3 && (u.phone ?? '').includes(digits)));
  // A lost or stolen phone: sign an owner or staff member out everywhere (they can sign in again)
  const acts = (u: User) => u.kind === 'admin' ? null : <span className="acts-in">
    <button className="btn text small" aria-label={`Sign out ${u.name} everywhere`} onClick={() => setEnding(u)}>Sign out</button>
    {u.kind === 'staff' && <button className="btn text small" onClick={() => setRemoving(u)}>Remove access</button>}</span>;

  let body;
  if (failed) body = <LoadFailed what="users" message={failed} retry={reload} />;
  else if (!rows) body = null;
  else if (!list.length) body = <div className="empty"><p><b>No one matches “{q}”</b></p></div>;
  else if (wide) {
    body = (
      <table className="tbl"><thead><tr><th>Name</th><th>Lathi</th><th>Role</th><th className="r">Joined</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>{list.map(u => (
          <tr key={u.id}><td className="two"><b>{u.name}</b><span>{contact(u)}</span></td><td>{u.firm ?? <span className="dim">—</span>}</td><td>{role(u)}</td>
            <td className="r">{showDate(u.created_at, todayIST(), true)}</td><td className="acts">{acts(u)}</td></tr>))}
        </tbody></table>
    );
  } else {
    body = (
      <div className="list">{list.map(u => (
        <div className="row" key={u.id}><span className="grow"><span className="name">{u.name}</span>
          <span className="line2 wrap">{role(u)} · {u.firm ?? contact(u)}</span></span>{acts(u)}</div>))}</div>
    );
  }

  return (
    <AdminFrame title="Users" sub={rows ? `${rows.length === 1 ? '1 person' : `${rows.length} people`} signed in to Saakh.` : failed ? '' : 'Loading…'}>
      {rows && <div className="toolbar"><label className="input"><Icon name="search" size={16} />
        <input maxLength={100} type="search" aria-label="Search users" placeholder="Name, email, mobile or lathi" value={q} onChange={e => setQ(e.target.value)}
          enterKeyHint="search" autoComplete="off" spellCheck={false} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label></div>}
      {body}
      {removing && <Reasoned title={`Remove ${removing.name}'s access?`} onClose={close} button="Remove access" danger
        intro={`${removing.name} is signed out of ${removing.firm ?? 'their lathi'} and can't come back without a new join code or PIN from the owner.`}
        run={async r => { await call('admin_remove_user', { p_user_id: removing.id, p_reason: r }); setRemoving(null); toast.show(`${removing.name} removed`); reload(); }} />}
      {ending && <Reasoned title={`Sign ${ending.name} out everywhere?`} onClose={close} button="Sign out everywhere" danger
        intro={`Every phone and computer signed in as ${ending.name} is signed out at once. ${ending.kind === 'staff' && ending.pin
          ? 'To come back they need their PIN and their owner\'s approval. For a stolen phone, ask the owner for a New PIN.'
          : ending.kind === 'staff' ? 'They can sign in again with Google, so for a stolen phone use Remove access instead.'
          : 'They can sign in again with Google, so for a stolen phone also Suspend their lathi until their Google account is safe.'}`}
        run={async r => { await call('admin_end_sessions', { p_user_id: ending.id, p_reason: r }); setEnding(null); toast.show(`${ending.name} signed out everywhere`); }} />}
      {toast.el}
    </AdminFrame>
  );
}

// ------------------------------------------------------------------ Activity log (designs 44, 51)

const time = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

export function Activity() {
  const { rows, failed, reload } = useAdminList<Event[]>('admin_activity', { p_limit: 300 });
  const today = todayIST();
  const groups = new Map<string, Event[]>();
  for (const e of rows ?? []) {
    const day = todayIST(new Date(e.at));
    groups.set(day, [...(groups.get(day) ?? []), e]);
  }
  return (
    <AdminFrame title="Activity log" sub="Every lock, unlock, approval and removal, newest first.">
      {failed ? <LoadFailed what="the activity log" message={failed} retry={reload} />
        : !rows ? <p className="sub">Loading…</p>
        : !rows.length ? <div className="empty"><p><b>Nothing has happened yet</b></p></div>
        : [...groups].map(([day, list]) => (
          <section key={day} aria-label={day}>
            <p className="day-h">{day === today ? 'Today' : showDate(day, today, true)}</p>
            <div className="list">{list.map((e, i) => (
              <div className="row ev" key={i}><span className="when num">{time(e.at)}</span>
                <span className="grow"><span className="name">{eventWords(e)}</span>
                  <span className="line2 wrap">{[e.who, e.firm].filter(Boolean).join(' · ')}</span></span></div>))}</div>
          </section>))}
    </AdminFrame>
  );
}

// ------------------------------------------------------------------ Problems (designs 45, 52)
const grouped = (who: string) => who.replace(/\b(\d{5})(\d{5})\b/g, '$1 $2'); // a mobile reads 98111 00011, as everywhere else
type Problem = { at: string; what: string; who: string; firm: string | null; times: number };

export function Problems() {
  const wide = useWide();
  const { rows, failed, reload } = useAdminList<Problem[]>('admin_problems');
  const today = todayIST();
  const when = (iso: string) => `${showDate(iso, today)}, ${time(iso)}`;
  let body;
  if (failed) body = <LoadFailed what="problems" message={failed} retry={reload} />;
  else if (!rows) body = null;
  else if (!rows.length) body = <div className="empty"><p><b>Nothing went wrong in the last 2 days</b></p></div>;
  else if (wide) {
    body = (
      <table className="tbl"><thead><tr><th>What failed</th><th>Who</th><th className="r">Times</th><th className="r">Last time</th></tr></thead>
        <tbody>{rows.map((p, i) => (
          <tr key={i}><td><span className="tag warn">{p.what}</span></td><td className="two">{grouped(p.who)}{p.firm && <span>{p.firm}</span>}</td>
            <td className="r num">{p.times}</td><td className="r">{when(p.at)}</td></tr>))}
        </tbody></table>
    );
  } else {
    body = (
      <div className="list">{rows.map((p, i) => (
        <div className="lathi" key={i}><div className="top"><b>{p.what}</b><span className="num">{when(p.at)}</span></div>
          <p className="sub">{grouped(p.who)}{p.firm ? ` · ${p.firm}` : ''} · {p.times === 1 ? 'once' : `${p.times} times`}</p></div>))}</div>
    );
  }
  return <AdminFrame title="Problems" sub={rows ? 'Wrong join codes and PINs, sign-in pauses and hourly limits reached, in the last 2 days.' : failed ? '' : 'Loading…'}>{body}</AdminFrame>;
}
