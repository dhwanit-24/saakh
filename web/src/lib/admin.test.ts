import { describe, expect, it } from 'vitest';
import { checkSetting, eventWords, shownStatus } from './admin';

describe('lathi status the admin sees', () => {
  const today = '2026-12-19';
  it('active with time left', () => expect(shownStatus({ status: 'active', paid_until: '2027-06-01' }, today)).toBe('active'));
  it('payment due within 15 days', () => expect(shownStatus({ status: 'active', paid_until: '2027-01-03' }, today)).toBe('payment_due'));
  it('plan ended once the date has passed', () => expect(shownStatus({ status: 'active', paid_until: '2026-12-18' }, today)).toBe('ended'));
  it('suspended, waiting and rejected stay as they are', () => {
    expect(shownStatus({ status: 'unpaid', paid_until: '2027-06-01' }, today)).toBe('unpaid');
    expect(shownStatus({ status: 'waiting', paid_until: null }, today)).toBe('waiting');
    expect(shownStatus({ status: 'rejected', paid_until: null }, today)).toBe('rejected');
  });
});

describe('activity log in words', () => {
  const e = { at: '', person: 'Rahul Mane', firm: 'Test Lathi A', who: 'Owner A', reason: null };
  it('locks and unlocks', () => {
    expect(eventWords({ ...e, action: 'locked' })).toBe('Locked Rahul Mane');
    expect(eventWords({ ...e, action: 'unlocked', reason: 'paid_settled' })).toBe('Unlocked Rahul Mane · paid back');
  });
  it('admin actions, with the reason', () => expect(eventWords({ ...e, person: null, action: 'firm_unpaid', reason: 'no payment' })).toBe('Lathi suspended · no payment'));
});

describe('admin settings checks (same rules as the database)', () => {
  it('limits are whole numbers above 0', () => {
    expect(checkSetting('page_open_limit_per_hour', '100')).toBeUndefined();
    expect(checkSetting('page_open_limit_per_hour', '1,000')).toBeUndefined();
    expect(checkSetting('page_open_limit_per_hour', '0')).toBeTruthy();
    expect(checkSetting('membership_price_inr', '9.5')).toBeTruthy();
  });
  it('the payment number must be a mobile; the help number may be empty', () => {
    expect(checkSetting('payment_whatsapp', '93138 84399')).toBeUndefined();
    expect(checkSetting('payment_whatsapp', '')).toBeTruthy();
    expect(checkSetting('help_whatsapp', '')).toBeUndefined();
    expect(checkSetting('help_whatsapp', '12345')).toBeTruthy();
  });
});
