import { useEffect, type ReactNode } from 'react';
import { Navigate } from 'react-router';
import { useSession } from '../lib/session';
import { configured } from '../lib/supabase';
import { routeFor, zoneFor, type Zone } from '../lib/route';
import { normPhone, showPhone } from '../lib/phone';
import { showDate, todayIST } from '../lib/dates';
import { fillMessage, waLink } from '../lib/whatsapp';
import { Icon } from '../ui/Icon';
import { BrandBar, SoloFrame } from '../ui/Frames';
import { SignOutButton } from '../ui/SignOut';

export const Wait = () => <div className="wait" role="status">Loading…</div>;

// Shows children only to the people who belong here; everyone else goes to their own page.
export function Gate({ allow, children }: { allow: Zone[]; children: ReactNode }) {
  const s = useSession();
  if (!configured) return <Setup />;
  if (!s.ready) return <Wait />;
  if (s.error) return <Trouble />;
  if (!allow.includes(zoneFor(s))) return <Navigate to={routeFor(s)} replace />;
  return <>{children}</>;
}

// "/" and unknown addresses: straight to the right page.
export function Landing() {
  const s = useSession();
  if (!configured) return <Setup />;
  if (!s.ready) return <Wait />;
  if (s.error) return <Trouble />;
  return <Navigate to={routeFor(s)} replace />;
}

function Setup() {
  return (
    <SoloFrame compact top={<BrandBar />}>
      <div className="empty"><Icon name="info" size={24} /><p><b>The website isn't connected to Supabase yet</b></p>
        <p className="sub">Paste the publishable key into web/.env.local, then restart the site.</p></div>
    </SoloFrame>
  );
}

function Trouble() {
  const { error, refresh } = useSession();
  return (
    <SoloFrame compact top={<BrandBar />}>
      <div className="empty"><Icon name="alert" size={24} /><p><b>Couldn't reach Saakh</b></p>
        <p className="sub">{error?.message}</p>
        <div className="hrow"><button className="btn secondary" onClick={refresh}><Icon name="refresh" size={16} />Try again</button>
          <SignOutButton /></div></div>
    </SoloFrame>
  );
}

const SignOut = () => <SignOutButton />;

export function Waiting() {
  const { me, settings, refresh } = useSession();
  const firm = me!.firm!;
  // Coming back to the tab re-checks, so an approval shows without a manual refresh.
  useEffect(() => {
    const on = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [refresh]);
  const day = todayIST(new Date(firm.created_at));
  const wa = waLink(settings.payment_whatsapp ?? '', `Hi, I registered ${firm.name} (${showPhone(firm.phone)}) on Saakh.`);
  return (
    <SoloFrame compact top={<BrandBar />} dock={<>{wa && <a className="btn secondary block" href={wa} target="_blank" rel="noreferrer"><Icon name="whatsapp" />Message Saakh on WhatsApp</a>}<SignOut /></>}>
      <div className="stack"><h1 className="title">Waiting for approval</h1>
        <p className="lead">Saakh will call you on <span className="num">{showPhone(firm.phone)}</span> to confirm {firm.name} and take the first payment.</p></div>
      <ol className="steps" aria-label="Steps to start">
        <li className="done"><span className="st"><Icon name="check" size={16} /></span><span><b>Registered</b>
          <span className="sub" style={{ display: 'block' }}>{day === todayIST() ? `Today, ${showDate(day)}` : showDate(day)}</span></span></li>
        <li className="now"><span className="st" /><span><b>Saakh calls you and takes the first payment</b></span></li>
        <li className="next"><span className="st" /><span><b>You start checking customers</b></span></li>
      </ol>
      <section aria-labelledby="sent-h"><div className="section-h"><h2 id="sent-h">What you sent</h2></div>
        <dl className="kv">
          <div><dt>Your name</dt><dd>{firm.owner_name}</dd></div>
          <div><dt>Lathi</dt><dd>{firm.name}</dd></div>
          <div><dt>Mobile</dt><dd>{showPhone(firm.phone)}</dd></div>
          <div><dt>City or area</dt><dd>{firm.location}</dd></div>
        </dl></section>
    </SoloFrame>
  );
}

export function NotApproved() {
  const { me, settings } = useSession();
  const firm = me!.firm!;
  const wa = waLink(settings.payment_whatsapp ?? '', `Hi, about ${firm.name} (${showPhone(firm.phone)}) on Saakh.`);
  return (
    <SoloFrame compact top={<BrandBar />} dock={<>{wa && <a className="btn primary block" href={wa} target="_blank" rel="noreferrer"><Icon name="whatsapp" />Message Saakh on WhatsApp</a>}<SignOut /></>}>
      <div className="stack"><h1 className="title">Not approved yet</h1><p className="lead">Saakh could not approve {firm.name}.</p></div>
      {firm.reject_reason && <div className="verdict warn"><p className="sub" style={{ color: 'inherit' }}>Reason from Saakh</p><p>“{firm.reject_reason}”</p></div>}
      <p className="lead">Saakh can still approve your lathi after talking to you.</p>
    </SoloFrame>
  );
}

export function PlanEnded() {
  const { me, settings } = useSession();
  const firm = me!.firm!;
  // Saakh paused it for another reason than the plan: say why and ask to contact Saakh, never to pay.
  if (firm.status === 'unpaid' && !firm.pause_for_payment) {
    const help = normPhone(settings.help_whatsapp || settings.payment_whatsapp || '');
    const wa = waLink(help, `Hi, about ${firm.name} (${showPhone(firm.phone)}) on Saakh. It is paused.`);
    const owner = me!.kind === 'master';
    return (
      <SoloFrame compact top={<BrandBar />} dock={<>{wa && <a className="btn primary block" href={wa} target="_blank" rel="noreferrer"><Icon name="whatsapp" />Message Saakh on WhatsApp</a>}
        {!owner && <a className="btn secondary block" href={`tel:+91${firm.phone}`}><Icon name="phone" />Call {firm.owner_name.split(' ')[0]}</a>}<SignOut /></>}>
        <div className="stack"><h1 className="title">Saakh has paused {firm.name}</h1>
          {firm.pause_reason && <p className="lead">Reason: {firm.pause_reason}</p>}
          <p className="lead">Checking and locking are paused until Saakh restores it.</p></div>
        <p className="notice info"><Icon name="info" size={16} /><span>Your locks stay visible to other lathis while it is paused.</span></p>
      </SoloFrame>
    );
  }
  // Past its date the plan ended; before it, Saakh paused it for the subscription.
  const paused = !!firm.paid_until && firm.paid_until >= todayIST();
  const ended = paused ? `Saakh has paused ${firm.name}'s plan. `
    : firm.paid_until ? `${firm.name}'s plan ended on ${showDate(firm.paid_until, todayIST(), true)}. ` : '';
  const title = paused ? 'Your Saakh plan is paused' : 'Your Saakh plan has ended';
  if (me!.kind !== 'master') {
    // Staff can't pay; the owner renews.
    return (
      <SoloFrame compact top={<BrandBar />} dock={<><a className="btn primary block" href={`tel:+91${firm.phone}`}><Icon name="phone" />Call {firm.owner_name.split(' ')[0]}</a><SignOut /></>}>
        <div className="stack"><h1 className="title">{title}</h1>
          <p className="lead">{ended}Checking is paused until {firm.owner_name} renews it.</p></div>
      </SoloFrame>
    );
  }
  const number = normPhone(settings.payment_whatsapp ?? '');
  const wa = waLink(number, fillMessage(settings.payment_message ?? '', firm.name, firm.phone));
  return (
    <SoloFrame compact top={<BrandBar />} dock={<>{wa && <a className="btn primary block" href={wa} target="_blank" rel="noreferrer"><Icon name="whatsapp" />Pay on WhatsApp</a>}
      {number && <a className="btn secondary block" href={`tel:+91${number}`}><Icon name="phone" />Call Saakh</a>}<SignOut /></>}>
      <div className="stack"><h1 className="title">{title}</h1>
        <p className="lead">{ended}Checking and locking are paused until Saakh renews it.</p></div>
      <p className="notice info"><Icon name="info" size={16} /><span>Your locks stay visible to other lathis while the plan is paused.</span></p>
    </SoloFrame>
  );
}
