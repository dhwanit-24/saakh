import { describe, expect, it } from 'vitest';
import { planReminder } from './plan';

describe('payment reminder (shows 15 days before the plan runs out)', () => {
  const today = '2026-12-19';
  it('not yet: 16 days left', () => expect(planReminder(16, '2027-01-04', today)).toBeNull());
  it('15 days left', () => expect(planReminder(15, '2027-01-03', today)).toBe('Your plan ends in 15 days, on 3 Jan 2027'));
  it('tomorrow', () => expect(planReminder(1, '2026-12-20', today)).toBe('Your plan ends tomorrow, on 20 Dec'));
  it('today (still usable until midnight)', () => expect(planReminder(0, '2026-12-19', today)).toBe('Your plan ends today'));
  it('no date or already ended: nothing (the plan-ended screen takes over)', () => {
    expect(planReminder(null, null, today)).toBeNull();
    expect(planReminder(-1, '2026-12-18', today)).toBeNull();
  });
});
