import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Icon } from './Icon';
import { useSession } from '../lib/session';
import { routeFor } from '../lib/route';

// The phone layout below 768px wide, the PC layout above, as in the approved designs.
export function useWide() {
  const q = '(min-width: 768px)';
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

// The logo goes to this person's home: Home for lathis, Pending for the admin, the sign-in page when signed out.
export function Mark() {
  const s = useSession();
  return (
    <Link className="mark" to={routeFor(s)}><span role="img" aria-label="Saakh, home"><span className="hi" aria-hidden="true">सा</span><span aria-hidden="true">kh</span></span></Link>
  );
}

export const Role = () => {
  const { me } = useSession();
  if (!me) return null;
  return <span className="role">{me.kind === 'admin' ? 'Admin' : me.kind === 'master' ? 'Owner' : 'Staff'}</span>;
};

export const BrandBar = ({ end }: { end?: ReactNode }) => (
  <header className="topbar"><Mark />{end && <div className="end">{end}</div>}</header>
);

// True when this tab came here from another Saakh screen, so Back can simply step back (React Router keeps idx).
export const cameFromApp = () => ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;

// back: where Back leads, or a step to run (e.g. back from a check screen to its form).
// Back steps back in history when it can, so the phone's own back gesture doesn't bring the screen back;
// a screen opened fresh (a pasted address, a new tab) goes to `back` in its place.
export function TopBar({ title, back, end }: { title: string; back?: string | (() => void); end?: ReactNode }) {
  const navigate = useNavigate();
  const goBack = () => typeof back === 'function' ? back() : cameFromApp() ? navigate(-1) : navigate(back!, { replace: true });
  return (
    <header className={`topbar${back ? ' back' : ''}`}>
      {/* type="button": inside a form, Enter must send the form, not press Back */}
      {back && <button type="button" className="iconbtn" aria-label="Back" onClick={goBack}><Icon name="back" /></button>}
      <h1>{title}</h1>
      {end && <div className="end">{end}</div>}
    </header>
  );
}

const TABS = [['Home', 'home', '/home'], ['Check', 'search', '/check'], ['Locked', 'lock', '/locked'], ['Lathi', 'lathi', '/lathi']] as const;

// A customer record belongs to the Check tab, or to Locked when it was opened from there.
function useTabActive() {
  const { pathname, state } = useLocation();
  const recordTab = String((state as { from?: string } | null)?.from ?? '').startsWith('/locked') ? '/locked' : '/check';
  return (to: string) => pathname.startsWith(to) || (to === recordTab && pathname.startsWith('/person'));
}

function TabBar() {
  const active = useTabActive();
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map(([n, i, to]) => (
        <Link key={to} to={to} className="tab" aria-current={active(to) ? 'page' : undefined}><span className="pill"><Icon name={i} /></span>{n}</Link>
      ))}
    </nav>
  );
}

function PcTop() {
  const { me } = useSession();
  const active = useTabActive();
  return (
    <header className="pc-top">
      <Mark />
      <nav aria-label="Main">
        {TABS.map(([n, i, to]) => <Link key={to} to={to} aria-current={active(to) ? 'page' : undefined}><Icon name={i} size={16} /><span className="t">{n}</span></Link>)}
      </nav>
      <div className="end">{me?.firm && <span>{me.name} · {me.firm.name}</span>}<Role /></div>
    </header>
  );
}

// The design's "You're offline" (design 32): shown at the top of the app while the phone has no connection.
function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on); window.addEventListener('offline', on);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);
  useEffect(() => {
    if (online) return;
    const t = setInterval(() => setOnline(navigator.onLine), 3000); // some browsers miss the "online" event
    return () => clearInterval(t);
  }, [online]);
  return online;
}

// A screen inside the app (the four tabs). phoneTop is the phone's top bar; the PC uses its top nav.
// Forms hide the tab bar on a phone (as in the designs); a bottom button sits above the tabs when both show.
export function OwnerFrame({ phoneTop, children, dock, tabs = true }: { phoneTop: ReactNode; children: ReactNode; dock?: ReactNode; tabs?: boolean }) {
  const wide = useWide();
  const online = useOnline();
  const offline = online ? null : (
    <div className="notice" role="status"><Icon name="wifioff" size={16} /><div><b>You're offline</b>Check your mobile data or Wi-Fi. Saakh tries again when you're back.</div></div>
  );
  if (wide) return <div className="pc"><PcTop /><main className="pc-canvas">{offline}{children}{dock}</main></div>;
  return (
    <div className="app">
      {phoneTop}
      <main className="main">{offline}{children}</main>
      {dock && <div className={`dock${tabs ? ' above-tabs' : ''}`}>{dock}</div>}
      {tabs && <TabBar />}
    </div>
  );
}

// A screen outside the app (getting in, waiting, plan ended): one column, the same on phone and PC.
// compact: a short form or notice takes only the room it needs, its buttons right under it (a card on a PC).
export const SoloFrame = ({ top, children, dock, compact }: { top: ReactNode; children: ReactNode; dock?: ReactNode; compact?: boolean }) => (
  <div className={`app solo${compact ? ' compact' : ''}`}>
    {top}
    <main className="main">{children}</main>
    {dock && <div className="dock">{dock}</div>}
  </div>
);
