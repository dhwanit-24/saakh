import { lazy, Suspense, useEffect, useLayoutEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigationType } from 'react-router';
import { Gate, Landing, NotApproved, PlanEnded, Wait, Waiting } from './screens/Status';
import { AuthCallback, Register, SignIn, Start } from './screens/GettingIn';
import { Help, Home, Privacy, Rules, Terms } from './screens/Owner';
import { Locked } from './screens/Locked';
import { Check } from './screens/Check';
import { LockNew } from './screens/LockNew';
import { EditPersonRoute, LathiRoute, LockRoute, LockedByRoute, PersonLayout, UnlockRoute } from './screens/Person';
import { AddStaffPage, EditLathiPage, Lathi } from './screens/LathiTab';
import { Join, StaffSignIn } from './screens/Staff';
import { updateWaiting } from './lib/update';
// The admin pages are loaded only when the admin opens them, so lathis' phones download less.
const Pending = lazy(() => import('./screens/admin/Admin').then(m => ({ default: m.Pending })));
const AllLathis = lazy(() => import('./screens/admin/Lathis').then(m => ({ default: m.AllLathis })));
const Records = lazy(() => import('./screens/admin/Records').then(m => ({ default: m.Records })));
const Users = lazy(() => import('./screens/admin/People').then(m => ({ default: m.Users })));
const Activity = lazy(() => import('./screens/admin/People').then(m => ({ default: m.Activity })));
const Problems = lazy(() => import('./screens/admin/People').then(m => ({ default: m.Problems })));
const AdminSettings = lazy(() => import('./screens/admin/Settings').then(m => ({ default: m.AdminSettings })));

// A new screen opens at its top; Back returns to where you were (the browser keeps that).
// A record's own pop-ups (lock, unlock, lathi, all lathis) open over the record without moving it.
function ScrollTop() {
  const { pathname } = useLocation();
  const how = useNavigationType();
  const screen = pathname.replace(/^(\/person\/[^/]+)\/(?:lock|unlock|locked-by|lathi\/[^/]+)$/, '$1');
  useLayoutEffect(() => { if (how !== 'POP') window.scrollTo({ top: 0, behavior: 'instant' }); }, [screen]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

// A newer Saakh came out while a form had typing in it: the next screen opens in the new version (lib/update.ts).
function LoadNewVersion() {
  const { key } = useLocation();
  useEffect(() => { if (updateWaiting()) window.location.reload(); }, [key]);
  return null;
}

// Every screen has its own address. Gate sends anyone who doesn't belong to their own page.
export default function App() {
  return (
    <Suspense fallback={<Wait />}>
      <ScrollTop />
      <LoadNewVersion />
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/sign-in" element={<Gate allow={['signed-out', 'device']}><SignIn /></Gate>} />
      <Route path="/staff" element={<Gate allow={['signed-out', 'device']}><StaffSignIn /></Gate>} />

      <Route path="/start" element={<Gate allow={['start']}><Start /></Gate>} />
      <Route path="/register" element={<Gate allow={['start']}><Register /></Gate>} />
      <Route path="/join" element={<Gate allow={['start']}><Join /></Gate>} />

      <Route path="/waiting" element={<Gate allow={['waiting']}><Waiting /></Gate>} />
      <Route path="/not-approved" element={<Gate allow={['not-approved']}><NotApproved /></Gate>} />
      <Route path="/plan-ended" element={<Gate allow={['plan-ended']}><PlanEnded /></Gate>} />

      <Route path="/home" element={<Gate allow={['app']}><Home /></Gate>} />
      <Route path="/check" element={<Gate allow={['app']}><Check /></Gate>} />
      <Route path="/locked" element={<Gate allow={['app']}><Locked /></Gate>} />
      <Route path="/lathi" element={<Gate allow={['app']}><Lathi /></Gate>} />
      <Route path="/lathi/add-staff" element={<Gate allow={['app']}><AddStaffPage /></Gate>} />
      <Route path="/lathi/edit" element={<Gate allow={['app']}><EditLathiPage /></Gate>} />
      <Route path="/lock-new" element={<Gate allow={['app']}><LockNew /></Gate>} />
      <Route path="/person/:id" element={<Gate allow={['app']}><PersonLayout /></Gate>}>
        <Route index element={null} />
        <Route path="lathi/:firmId" element={<LathiRoute />} />
        <Route path="locked-by" element={<LockedByRoute />} />
        <Route path="lock" element={<LockRoute />} />
        <Route path="unlock" element={<UnlockRoute />} />
        <Route path="edit" element={<EditPersonRoute />} />
      </Route>
      <Route path="/help" element={<Gate allow={['start', 'waiting', 'not-approved', 'plan-ended', 'app', 'admin']}><Help /></Gate>} />
      {/* Anyone can read these, signed in or not (Register opens them in a new tab, which on an iPhone home-screen icon has no sign-in). */}
      <Route path="/rules" element={<Rules />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/terms" element={<Terms />} />

      <Route path="/admin" element={<Navigate to="/admin/pending" replace />} />
      <Route path="/admin/pending" element={<Gate allow={['admin']}><Pending /></Gate>} />
      <Route path="/admin/lathis" element={<Gate allow={['admin']}><AllLathis /></Gate>} />
      <Route path="/admin/records" element={<Gate allow={['admin']}><Records /></Gate>} />
      <Route path="/admin/users" element={<Gate allow={['admin']}><Users /></Gate>} />
      <Route path="/admin/activity" element={<Gate allow={['admin']}><Activity /></Gate>} />
      <Route path="/admin/problems" element={<Gate allow={['admin']}><Problems /></Gate>} />
      <Route path="/admin/settings" element={<Gate allow={['admin']}><AdminSettings /></Gate>} />

      <Route path="*" element={<Landing />} />
    </Routes>
    </Suspense>
  );
}
