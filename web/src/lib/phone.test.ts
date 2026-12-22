import { describe, expect, it } from 'vitest';
import { normPhone, validPhone, showPhone, cleanName, validName } from './phone';

describe('mobile numbers, the same way the database reads them', () => {
  it('keeps only the digits', () => expect(normPhone('98220 41187')).toBe('9822041187'));
  it('drops +91 and 91 in front', () => {
    expect(normPhone('+91 98220-41187')).toBe('9822041187');
    expect(normPhone('919822041187')).toBe('9822041187');
  });
  it('drops a leading 0', () => expect(normPhone('09822041187')).toBe('9822041187'));
  it('accepts 10 digits starting 6 to 9', () => {
    expect(validPhone('98220 41187')).toBe(true);
    expect(validPhone('6000000000')).toBe(true);
  });
  it('refuses short, long, or starting 0 to 5', () => {
    expect(validPhone('98220')).toBe(false);
    expect(validPhone('982204118799')).toBe(false);
    expect(validPhone('5822041187')).toBe(false);
    expect(validPhone('')).toBe(false);
  });
  it('shows a number in two groups of five', () => expect(showPhone('9822041187')).toBe('98220 41187'));
});

describe('names, the same way the database reads them', () => {
  it('trims and squeezes spaces', () => expect(cleanName('  Ramesh   Patil ')).toBe('Ramesh Patil'));
  it('needs 2 to 100 characters', () => {
    expect(validName('R')).toBe(false);
    expect(validName(' R ')).toBe(false);
    expect(validName('Om')).toBe(true);
    expect(validName('x'.repeat(100))).toBe(true);
    expect(validName('x'.repeat(101))).toBe(false);
  });
});
