// Where a person belongs, from their sign-in and what me() returns. Every screen group checks this,
// so a page someone shouldn't be on sends them to the right one.

export type FirmStatus = 'waiting' | 'active' | 'payment_due' | 'unpaid' | 'removed' | 'rejected';

export type Firm = {
  id: string;
  name: string;
  owner_name: string;
  location: string;
  phone: string;
  status: FirmStatus;
  reject_reason: string | null;
  pause_reason: string | null;     // why Saakh paused it (status unpaid), shown to its owner and staff
  pause_for_payment: boolean;      // paused because the subscription ran out: it is asked to pay
  paid_until: string | null;
  days_left: number | null;
  usable: boolean;
  created_at: string;
};

// The database keeps its own words: firm = lathi, master = owner.
export type Me = {
  user_id: string;
  name: string;
  kind: 'master' | 'staff' | 'admin';
  email: string | null;
  phone: string | null;
  firm: Firm | null;
} | null;

// device: a staff phone signed in for the PIN path (a no-password device session) but not approved yet.
export type Zone = 'signed-out' | 'device' | 'start' | 'admin' | 'waiting' | 'not-approved' | 'plan-ended' | 'app';

export type State = { signedIn: boolean; device?: boolean; me: Me };

export function zoneFor({ signedIn, device, me }: State): Zone {
  if (!signedIn) return 'signed-out';
  if (!me) return device ? 'device' : 'start';
  if (me.kind === 'admin') return 'admin';
  if (!me.firm) return 'start';
  if (me.firm.status === 'waiting') return 'waiting';
  if (me.firm.status === 'rejected') return 'not-approved';
  if (me.firm.usable) return 'app';
  return 'plan-ended';
}

const LANDING: Record<Zone, string> = {
  'signed-out': '/sign-in',
  device: '/staff',
  start: '/start',
  admin: '/admin/pending',
  waiting: '/waiting',
  'not-approved': '/not-approved',
  'plan-ended': '/plan-ended',
  app: '/home',
};

export const routeFor = (s: State) => LANDING[zoneFor(s)];
