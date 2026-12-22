import { describe, expect, it } from 'vitest';
import { todayIST, addYears, showDate } from './dates';

describe('dates follow India time, like the database', () => {
  it('today in India, even when it is still yesterday in London', () => {
    expect(todayIST(new Date('2026-12-18T20:00:00Z'))).toBe('2026-12-19'); // 01:30 in India
    expect(todayIST(new Date('2026-12-19T18:00:00Z'))).toBe('2026-12-19'); // 23:30 in India
  });
  it('one year on', () => {
    expect(addYears('2026-12-19', 1)).toBe('2027-12-19');
    expect(addYears('2028-02-29', 1)).toBe('2029-02-28');
  });
  it('shows dates the way the designs do', () => {
    expect(showDate('2026-12-19', '2026-12-19')).toBe('19 Dec');
    expect(showDate('2027-03-31', '2026-12-19')).toBe('31 Mar 2027');
    expect(showDate('2026-03-02T10:00:00Z', '2026-12-19', true)).toBe('2 Mar 2026');
  });
});
