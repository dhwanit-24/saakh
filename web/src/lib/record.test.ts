import { describe, expect, it } from 'vitest';
import { lockedLabel, verdictOf, tagOf, historyRows, daysSince, type HistoryRow, matchesLock } from './record';

const h = (over: Partial<HistoryRow>): HistoryRow => ({ event: 'locked', reason: null, note: null, at: '2026-11-02T10:00:00Z', firm_id: 'f2', firm: 'Sai Centering & Props', location: 'Pune', ...over });

describe('the answer on a record', () => {
  it('locked by one or more lathis', () => {
    expect(lockedLabel(1)).toBe('Locked by 1 lathi');
    expect(lockedLabel(2)).toBe('Locked by 2 lathis');
    expect(verdictOf(2, [h({})])).toEqual({ kind: 'locked', label: 'Locked by 2 lathis' });
  });
  it('paid back: no lock now, and someone was unlocked as paid', () => {
    expect(verdictOf(0, [h({ event: 'unlocked', reason: 'paid_settled' }), h({})])).toEqual({ kind: 'paid', label: 'Paid back' });
  });
  it('no locks', () => expect(verdictOf(0, [])).toEqual({ kind: 'none', label: 'No locks' }));
  it('the same answer as a tag on a search result', () => {
    expect(tagOf({ lock_count: 3, settled: false })).toEqual({ kind: 'locked', label: 'Locked by 3 lathis' });
    expect(tagOf({ lock_count: 0, settled: true })).toEqual({ kind: 'paid', label: 'Paid back' });
    expect(tagOf({ lock_count: 0, settled: false })).toEqual({ kind: 'none', label: 'No locks' });
  });
});

describe('history rows (owner rule: lathi name, then date and reason, then a Locked or Unlocked tag)', () => {
  const today = '2026-12-19';
  it('with the lathi named', () => {
    expect(historyRows([h({}), h({ event: 'unlocked', reason: 'paid_settled', at: '2026-08-18T10:00:00Z', firm: 'Metro Formwork' })], true, today)).toEqual([
      { title: 'Sai Centering & Props', sub: '2 Nov', note: null, kind: 'locked' },
      { title: 'Metro Formwork', sub: '18 Aug · paid back', note: null, kind: 'unlocked' },
    ]);
  });
  it("on a lathi's own page the date leads", () => {
    expect(historyRows([h({ event: 'unlocked', reason: 'other', note: 'settled in cash' })], false, today)).toEqual([
      { title: '2 Nov', sub: 'Other', note: 'settled in cash', kind: 'unlocked' },
    ]);
  });
});

describe('days since a lock', () => {
  it('in plain words', () => {
    expect(daysSince('2026-10-14T09:00:00Z', '2026-12-19')).toBe('66 days');
    expect(daysSince('2026-12-18T09:00:00Z', '2026-12-19')).toBe('1 day');
    expect(daysSince('2026-12-19T03:00:00Z', '2026-12-19')).toBe('today');
  });
});

describe('searching your own locks (as you type)', () => {
  const rows = [{ name: 'Rahul Mane', phone: '9815000001' }, { name: 'Santosh Jadhav', phone: '9822012345' }];
  it('by any part of the name, any case', () => expect(matchesLock(rows, 'jadh').map(r => r.name)).toEqual(['Santosh Jadhav']));
  it('by digits of the mobile, spaces ignored', () => expect(matchesLock(rows, '98150 0').map(r => r.name)).toEqual(['Rahul Mane']));
  it('empty shows everyone', () => expect(matchesLock(rows, '  ')).toHaveLength(2));
  it('a mobile pasted with +91, dashes or a leading 0', () => {
    for (const q of ['+91 98150 00001', '98150-00001', '098150 00001']) expect(matchesLock(rows, q).map(r => r.name)).toEqual(['Rahul Mane']);
  });
  it('a word with digits in it is a name search, not a mobile', () => expect(matchesLock(rows, 'rahul 1')).toEqual([]));
});
