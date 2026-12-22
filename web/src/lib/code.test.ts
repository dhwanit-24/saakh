import { describe, expect, it } from 'vitest';
import { countdown, putDigits, showCode } from './code';

describe('6-digit codes and PINs', () => {
  it('a typed or pasted code fills the boxes from where it lands, digits only', () => {
    expect(putDigits(['', '', '', '', '', ''], 0, '48 29-17')).toEqual(['4', '8', '2', '9', '1', '7']);
    expect(putDigits(['4', '8', '', '', '', ''], 2, '2')).toEqual(['4', '8', '2', '', '', '']);
    expect(putDigits(['', '', '', '', '', ''], 4, '1234')).toEqual(['', '', '', '', '1', '2']);
    expect(putDigits(['1', '2', '3', '', '', ''], 1, 'x')).toEqual(['1', '2', '3', '', '', '']);
  });
  it('shows a code in two groups of three', () => {
    expect(showCode('482917')).toBe('482 917');
  });
});

describe('the countdown on a join code', () => {
  it('minutes and seconds left', () => {
    expect(countdown(9 * 60_000 + 42_000)).toBe('9:42');
    expect(countdown(5_000)).toBe('0:05');
  });
  it('never below zero', () => {
    expect(countdown(-3000)).toBe('0:00');
  });
});
