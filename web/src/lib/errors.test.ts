import { describe, expect, it } from 'vitest';
import { explain } from './errors';

describe('database errors in plain words', () => {
  it('a bad mobile number points at the mobile field', () => {
    expect(explain({ message: 'saakh:invalid_phone' })).toEqual({ field: 'phone', message: 'Enter a 10-digit mobile number.' });
  });
  it('a refused registration does not say why (the database hides it on purpose)', () => {
    expect(explain({ message: 'saakh:register_failed' }).message).toMatch(/message Saakh/);
  });
  it('a missing reject reason points at the reason box', () => {
    expect(explain({ message: 'saakh:reason_required' }).field).toBe('reason');
  });
  it('a past paid-until date points at the date', () => {
    expect(explain({ message: 'saakh:paid_until_required' }).field).toBe('paid_until');
  });
  it('no internet reads as offline', () => {
    expect(explain(new TypeError('Failed to fetch')).message).toMatch(/offline/);
  });
  it('a call that took too long says so, so the lathi can try again', () => {
    expect(explain({ message: 'TimeoutError: signal timed out' }).message).toMatch(/took too long/);
    expect(explain({ message: 'AbortError: The operation was aborted.' }).message).toMatch(/took too long/);
  });
  it('a failed bot check on a staff phone asks to try again', () => {
    expect(explain({ message: 'captcha verification process failed', code: 'captcha_failed' }).message).toBe("Couldn't check this phone. Try again.");
    expect(explain({ message: 'request refused', code: 'captcha_failed' }).message).toBe("Couldn't check this phone. Try again.");
  });
  it('anything unknown is a calm try-again', () => {
    expect(explain({ message: 'boom' })).toEqual({ message: 'Something went wrong. Try again.' });
    expect(explain(null)).toEqual({ message: 'Something went wrong. Try again.' });
  });
});
