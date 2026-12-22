import { describe, expect, it } from 'vitest';
import { routeFor, zoneFor, type Me } from './route';

const firm = (over: Partial<NonNullable<Me>['firm']> = {}) => ({
  id: 'f1', name: 'Shree Ganesh Scaffolding', owner_name: 'Ramesh Patil', location: 'Hadapsar, Pune',
  phone: '9822041187', status: 'active' as const, reject_reason: null, pause_reason: null, pause_for_payment: true, paid_until: '2027-12-19',
  days_left: 365, usable: true, created_at: '2026-12-19T10:00:00Z', ...over,
});
const owner = (f = firm()): NonNullable<Me> => ({ user_id: 'u1', name: 'Ramesh Patil', kind: 'master', email: 'r@x.in', phone: '9822041187', firm: f });

describe('where each person belongs', () => {
  it('signed out goes to sign in', () => {
    expect(zoneFor({ signedIn: false, me: null })).toBe('signed-out');
    expect(routeFor({ signedIn: false, me: null })).toBe('/sign-in');
  });
  it('signed in with no Saakh account goes to register or join', () => {
    expect(routeFor({ signedIn: true, me: null })).toBe('/start');
  });
  it('the admin goes to pending lathis', () => {
    expect(routeFor({ signedIn: true, me: { user_id: 'a', name: 'Admin', kind: 'admin', email: 'a@x.in', phone: null, firm: null } })).toBe('/admin/pending');
  });
  it('a lathi waiting for approval waits', () => {
    expect(routeFor({ signedIn: true, me: owner(firm({ status: 'waiting', usable: false, paid_until: null, days_left: null })) })).toBe('/waiting');
  });
  it('a rejected lathi sees why', () => {
    expect(routeFor({ signedIn: true, me: owner(firm({ status: 'rejected', usable: false, reject_reason: 'No GST' })) })).toBe('/not-approved');
  });
  it('an unpaid lathi, or one past its paid date, is blocked', () => {
    expect(routeFor({ signedIn: true, me: owner(firm({ status: 'unpaid', usable: false })) })).toBe('/plan-ended');
    expect(routeFor({ signedIn: true, me: owner(firm({ status: 'active', usable: false, days_left: -1 })) })).toBe('/plan-ended');
  });
  it('a usable lathi goes home, payment due included', () => {
    expect(routeFor({ signedIn: true, me: owner() })).toBe('/home');
    expect(routeFor({ signedIn: true, me: owner(firm({ status: 'payment_due', days_left: 10 })) })).toBe('/home');
  });
  it('staff of a usable lathi go home too', () => {
    expect(routeFor({ signedIn: true, me: { ...owner(), kind: 'staff' } })).toBe('/home');
  });
  it('a staff phone signed in with a PIN but not approved yet waits on the staff screen', () => {
    expect(zoneFor({ signedIn: true, device: true, me: null })).toBe('device');
    expect(routeFor({ signedIn: true, device: true, me: null })).toBe('/staff');
  });
  it('once approved, that phone is staff like any other', () => {
    expect(routeFor({ signedIn: true, device: true, me: { ...owner(), kind: 'staff' } })).toBe('/home');
  });
  it('a member whose lathi is missing is sent to register or join', () => {
    expect(routeFor({ signedIn: true, me: { ...owner(), firm: null } })).toBe('/start');
  });
});
