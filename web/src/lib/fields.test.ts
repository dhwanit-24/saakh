import { describe, expect, it } from 'vitest';
import { cleanAs, countText } from './fields';

describe('number fields take only their own format', () => {
  it('mobile: digits only, stops at 10', () => {
    expect(cleanAs('phone', '98765 432109999')).toBe('9876543210');
    expect(cleanAs('phone', '98a76')).toBe('9876');
  });
  it('mobile: a pasted +91 or 0 in front is dropped, the 10 digits kept', () => {
    expect(cleanAs('phone', '+91 98765 43210', '')).toBe('9876543210');
    expect(cleanAs('phone', '098765 43210', '')).toBe('9876543210');
  });
  it('mobile: typed with +91 key by key, it ends as the right 10 digits (never cut into a wrong number)', () => {
    let v = '';
    for (const c of '+919876543210') v = cleanAs('phone', v + c, v);
    expect(v).toBe('9876543210');
    expect(cleanAs('phone', '0091 98765 43210', '')).toBe('9876543210');
    expect(cleanAs('phone', '91987654321', '9198765432')).toBe('91987654321'); // 11 digits stay visible; the form refuses them
  });
  it('mobile: deleting the first digit keeps the rest', () => {
    expect(cleanAs('phone', '512345678', '9512345678')).toBe('512345678');
  });
  it('mobile: must start with 6 to 9', () => {
    expect(cleanAs('phone', '5')).toBe('');
    expect(cleanAs('phone', '0')).toBe('');
  });
  it('GST: the GSTIN pattern, capitals, 15 at most', () => {
    expect(cleanAs('gst', '27abcpm4821k1zq')).toBe('27ABCPM4821K1ZQ');
    expect(cleanAs('gst', '27 ABCPM 4821 K1ZQ 99')).toBe('27ABCPM4821K1ZQ');
    expect(cleanAs('gst', 'A27')).toBe('27');          // a letter can't be the state code
    expect(cleanAs('gst', '27ABCPM4821K1XQ')).toBe('27ABCPM4821K1'); // the 14th must be Z
    expect(cleanAs('gst', "27'; drop table")).toBe('27DROPT');
    expect(cleanAs('gst', '27ABCP4821K1ZQ', '27ABCPM4821K1ZQ')).toBe('27ABCP4821K1ZQ'); // deleting one letter keeps the rest
  });
  it('bank: digits only, 18 at most; Aadhaar: 4 digits', () => {
    expect(cleanAs('bank', '1234-5678 9012 3456 7890')).toBe('123456789012345678');
    expect(cleanAs('aadhaar4', '48 21 9')).toBe('4821');
  });
  it('the counter', () => {
    expect(countText('phone', '98765')).toBe('5 / 10');
    expect(countText('gst', '27ABC')).toBe('5 / 15');
    expect(countText('bank', '1')).toBe('1 digit');
    expect(countText('bank', '12345678901')).toBe('11 digits');
    expect(countText('aadhaar4', '48')).toBe('2 / 4');
  });
});
