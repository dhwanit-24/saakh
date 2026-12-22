import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, type NavigateFunction } from 'react-router';
import { useSession } from '../lib/session';
import { routeFor } from '../lib/route';
import { keyFor } from '../lib/searchkey';
import { Icon } from '../ui/Icon';
import { BrandBar, cameFromApp, OwnerFrame, Role, SoloFrame, TopBar, useWide } from '../ui/Frames';
import { RequestsStrip } from './LathiTab';
import { planReminder } from '../lib/plan';
import { fillMessage, waLink } from '../lib/whatsapp';
import { normPhone } from '../lib/phone';

// Design 8: from 15 days before the plan runs out, the owner sees when it ends and can pay on WhatsApp.
function PlanReminder() {
  const { me, settings } = useSession();
  const firm = me!.firm!;
  const text = me!.kind === 'master' ? planReminder(firm.days_left, firm.paid_until) : null;
  if (!text) return null;
  const wa = waLink(settings.payment_whatsapp ?? '', fillMessage(settings.payment_message ?? '', firm.name, firm.phone));
  return (
    <div className="notice" role="status"><Icon name="clock" size={16} /><div><b>{text}</b>Pay Saakh to keep checking and locking.
      {wa && <><br /><a className="btn secondary small" href={wa} target="_blank" rel="noreferrer"><Icon name="whatsapp" />Pay on WhatsApp</a></>}</div></div>
  );
}

export function Home() {
  const { me } = useSession();
  const navigate = useNavigate();
  const wide = useWide();
  const [q, setQ] = useState('');
  const firm = me!.firm!;
  const owner = me!.kind === 'master';
  const first = me!.name.split(' ')[0];
  const search = (e: FormEvent) => { e.preventDefault(); navigate(`/check${q.trim() ? `?s=${keyFor(q.trim())}` : ''}`); };
  const placeholder = 'Phone, name, GST or Aadhaar last 4';

  if (wide) {
    return (
      <OwnerFrame phoneTop={null}>
        <div className="stack" style={{ maxWidth: 720, margin: '24px auto 0', width: '100%', gap: 24 }}>
          <PlanReminder />
          <RequestsStrip />
          <div className="stack"><h1 className="pc-title">Namaste, {first}</h1><p className="sub">{firm.name}</p></div>
          <form className="stack g12" role="search" onSubmit={search}>
            <label className="lb" htmlFor="pch-q" style={{ fontWeight: 600 }}>Check a customer before you give material</label>
            <div className="search"><label className="input"><Icon name="search" /><input maxLength={100} id="pch-q" value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} autoComplete="off" spellCheck={false} autoCorrect="off" /></label>
              <button className="btn primary">Search</button></div>
          </form>
          {owner && <section className="panel pad hrow wrap" aria-labelledby="pdnp-h" style={{ justifyContent: 'space-between' }}>
            <h2 id="pdnp-h" style={{ fontSize: 16, fontWeight: 600 }}>Customer did not pay?</h2>
            <Link className="btn secondary" to="/lock-new"><Icon name="lock" />Lock a new person</Link></section>}
        </div>
      </OwnerFrame>
    );
  }
  return (
    <OwnerFrame phoneTop={<BrandBar end={<Role />} />}>
      <PlanReminder />
      <RequestsStrip />
      <div className="stack"><h1 className="title">Namaste, {first}</h1><p className="sub">{firm.name}</p></div>
      <form className="stack g12" role="search" onSubmit={search}>
        <label className="lb" htmlFor="home-q" style={{ fontWeight: 600 }}>Check a customer before you give material</label>
        <label className="input" style={{ minHeight: 56 }}><Icon name="search" /><input maxLength={100} id="home-q" value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} autoComplete="off" spellCheck={false} autoCorrect="off" enterKeyHint="search" /></label>
      </form>
      {owner && <section className="stack g12" aria-labelledby="dnp-h">
        <h2 id="dnp-h" style={{ fontSize: 18, fontWeight: 600 }}>Customer did not pay?</h2>
        <Link className="btn primary block" to="/lock-new"><Icon name="lock" />Lock a new person</Link></section>}
    </OwnerFrame>
  );
}

// A tab that Register opened (Terms, Rules or Privacy, in a new tab so the form keeps what was typed): known once, at the start.
const FROM_REGISTER = history.length === 1 && document.referrer.startsWith(`${location.origin}/register`);

// Back from the pages anyone can open: the Lathi tab inside the app, else wherever this person belongs.
// In a tab Register opened, Back steps back inside the tab, then closes it, so the form is in front again.
function useBack() {
  const s = useSession();
  const navigate: NavigateFunction = useNavigate();
  const to = s.me?.firm?.usable ? '/lathi' : routeFor(s);
  if (FROM_REGISTER) {
    return () => { if (cameFromApp()) return navigate(-1); window.close(); if (!window.closed) navigate(to, { replace: true }); };
  }
  return to;
}

export function Rules() {
  const back = useBack();
  return (
    <SoloFrame top={<TopBar title="Saakh rules" back={back} />}>
      <ol className="rules">
        <li>Lock only a customer who really owes your lathi money or material.</li>
        <li>Unlock them as soon as they pay back.</li>
        <li>Tell every customer at hire time that they may be added if they don't pay.</li>
        <li>Type only the last 4 digits of Aadhaar. Never the full number.</li>
        <li>When another lathi calls about your lock, answer politely and honestly.</li>
        <li>Saakh can hold or remove a lock that looks wrong, after asking both lathis.</li>
      </ol>
    </SoloFrame>
  );
}

const QA = [
  ['Someone paid me back. How do I unlock?', 'Open Locked, choose the person, then Unlock and pick “Paid back”.'],
  ['There is a wrong lock on a customer.', 'Call the lathi that locked them first. If it is still wrong, message Saakh and we check it.'],
  ['My staff member got a new phone.', 'With Google: they sign in with the same Google account. With mobile and PIN: they sign in again, and you approve the new phone on Home.'],
  ['How do I renew my plan?', 'Message Saakh on WhatsApp before your plan ends. Saakh updates it after the payment.'],
  ["How do I put Saakh on my phone's home screen?", 'Android: open Saakh in Chrome, tap the menu, then Add to home screen or Install app. iPhone: open Saakh in Safari, tap Share, then Add to Home Screen. On iPhone, sign in once more inside the icon.'],
];

// Design 31: reach Saakh on WhatsApp or by phone, and the common questions.
export function Help() {
  const s = useSession();
  const firm = s.me?.firm;
  const back = useBack();
  const number = normPhone(s.settings.help_whatsapp || s.settings.payment_whatsapp || '');
  const wa = waLink(number, firm ? `Hi, I need help with Saakh. ${firm.name}.` : 'Hi, I need help with Saakh.');
  const hours = s.settings.help_hours?.trim();
  return (
    <SoloFrame top={<TopBar title="Get help" back={back} />}>
      {hours && <p className="lead">Saakh answers on WhatsApp, {hours}.</p>}
      {number && <div className="stack">
        {wa && <a className="btn primary block" href={wa} target="_blank" rel="noreferrer"><Icon name="whatsapp" />Message Saakh on WhatsApp</a>}
        <a className="btn secondary block" href={`tel:+91${number}`}><Icon name="phone" />Call Saakh</a></div>}
      <section aria-labelledby="qa-h"><div className="section-h"><h2 id="qa-h">Common questions</h2></div>
        <div className="list">{QA.map(([q, a], i) => (
          <details className="qa" key={q} open={i === 0}><summary>{q}<Icon name="chev" /></summary><p>{a}</p></details>
        ))}</div></section>
      <p className="fine"><Link to="/privacy">Privacy policy</Link> · <Link to="/terms">Terms</Link></p>
    </SoloFrame>
  );
}

// The privacy policy and the terms: open to anyone, signed in or not. Plain English; a Hindi version comes later.
const OFFICER_WA = 'https://wa.me/919313884399';
const list = (...items: ReactNode[]) => <ul>{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;

function LegalPage({ title, sections }: { title: string; sections: [string, ReactNode][] }) {
  const back = useBack();
  return (
    <SoloFrame top={<TopBar title={title} back={back} />}>
      <p className="sub">Last updated 20 December 2026</p>
      {sections.map(([h, body]) => <section className="doc" key={h}><h2>{h}</h2>{body}</section>)}
    </SoloFrame>
  );
}

export function Privacy() {
  return (
    <LegalPage title="Privacy policy" sections={[
      ['Who runs Saakh', <>
        <p>Saakh is run by Dhwanit Agrawal, who is also its Grievance Officer.</p>
        <p>For any question, complaint or request about your data, send a WhatsApp message to <a href={OFFICER_WA} target="_blank" rel="noreferrer" style={{ whiteSpace: 'nowrap' }}>+91 93138 84399</a>. Saakh replies within 15 days.</p></>],
      ['Who this covers', <p>Lathi owners and staff who use Saakh, and the customers that lathis record in it.</p>],
      ['What Saakh keeps', <>
        <p>About people who use Saakh:</p>
        {list('Name, Google email and mobile number.', 'Lathi name and city or area.', 'Staff PIN, kept only in scrambled form.')}
        <p>About customers a lathi records:</p>
        {list('Name and mobile number.', 'GST number.', 'Aadhaar: only the last 4 digits. Never the full number.',
          'Bank account: only the last 4 digits, plus a scrambled check used to stop duplicates. The full number is never stored.',
          'Site location and photo.', "Each lathi's note.", 'Lock and unlock dates, and which lathi locked or unlocked.')}
        <p>Logs: searches and records opened, for the hourly limits and security.</p></>],
      ['Why Saakh keeps it', list('So a lathi can check a customer before giving material.', 'For security and the hourly limits.')],
      ['Who can see it', <>
        {list('Approved lathis with a paid-up plan: owners and staff.', 'The Saakh admin.')}
        <p>Service providers that run Saakh:</p>
        {list('Supabase: the database and photos, in Mumbai, India.',
          "Cloudflare: hosts the website. Its bot check on staff sign-in sees the device's IP address and browser details.",
          'Google: sign-in.')}
        <p>Saakh never sells data and shows no ads.</p></>],
      ['How long Saakh keeps it', <>
        {list('Searches: 1 month.', 'Records opened: 2 days.', 'PIN tries: 30 days.', 'Unused sign-ins: 7 days.',
          'A customer with no active lock and no activity for 3 years is erased.')}
        <p>A lathi unlocks a customer when they pay.</p></>],
      ['Your rights', <>
        {list('Ask what Saakh holds about you and who can see it.', 'Ask Saakh to correct it.', 'Dispute a lock, or ask for your record to be erased.')}
        <p>Write to the Grievance Officer. Saakh may hold a record while it checks.</p>
        <p>From May 2027 you can also complain to the Data Protection Board of India.</p></>],
      ["Lathis' duties", list('Lock only real unpaid dues.', 'Write facts only.', 'Tell customers at hire time that they may be added if they don\'t pay.', 'Unlock as soon as the customer pays.')],
      ['Children', <p>Lathis must not record anyone under 18.</p>],
      ['Security and breaches', <>
        {list('Connections are encrypted.', 'Access rules decide who sees what.', 'PINs are kept only in scrambled form.')}
        <p>If there is a data breach, Saakh reports it to <span style={{ whiteSpace: 'nowrap' }}>CERT-In</span> within 6 hours and tells the people affected.</p></>],
      ['Browser storage', list('Your sign-in is kept in your browser, so you stay signed in.', 'No tracking or advertising cookies.', "Staff sign-in uses Cloudflare's bot check.")],
      ['Laws and changes', <>
        <p>Saakh is built to follow the Information Technology Act 2000 and its SPDI Rules 2011, and the Digital Personal Data Protection Act 2023 and its Rules as their parts come into force (main duties from May 2027).</p>
        <p>When this policy changes, the date at the top changes.</p></>],
    ]} />
  );
}

export function Terms() {
  return (
    <LegalPage title="Terms and conditions" sections={[
      ['Who may use Saakh', <p>Lathis (shops that rent out scaffolding and construction material) that Saakh approves. The owner is responsible for their staff and for the phones they approve.</p>],
      ['Signing in', <p>Owners and the admin sign in with Google. Staff sign in with the owner's join code, or with a mobile number and PIN. Keep PINs and codes private.</p>],
      ['Plan', list('The plan is paid to Saakh outside the app. The price and period are as agreed with Saakh when paying.',
        'Saakh shows the “paid until” date, and a reminder 15 days before it ends.',
        "After it ends, checking and locking stop until it is renewed. The lathi's locks stay visible to other lathis.")],
      ['What a lathi promises', list('Lock only a customer who really owes your lathi money or material.', 'Enter true details.',
        'Facts only in notes. No insults.', 'Only the last 4 digits of Aadhaar.',
        "Tell customers at hire time that they may be added if they don't pay.", 'Unlock as soon as they pay.',
        "Answer other lathis' calls about a lock politely and honestly.")],
      ['What a lathi must not do', list('Use Saakh to harass anyone.', 'Copy, sell or share records outside Saakh.',
        'Look up people for any reason other than deciding whether to give material.', 'Let others use your sign-in.')],
      ['Disputes', <p>A customer can complain to Saakh through the Grievance Officer named in the <Link to="/privacy">privacy policy</Link>. Saakh may hold, correct or remove a lock after asking both sides.</p>],
      ["What Saakh does and doesn't do", <p>Saakh keeps the shared record. It does not check every lock. “No locks” is not a guarantee: each lathi makes its own decision. Saakh may be unavailable at times.</p>],
      ['Responsibility', <p>Each lathi is responsible for its own locks and notes. Saakh is not responsible for a lathi's business decisions or losses.</p>],
      ['Ending', <p>A lathi can stop using Saakh by telling Saakh. Saakh may suspend or remove a lathi that doesn't pay or breaks these terms. Removing a lathi deletes its locks.</p>],
      ['Changes', <p>Saakh may update these terms. Lathis are asked to agree to the new version. These terms follow the law of India.</p>],
    ]} />
  );
}
