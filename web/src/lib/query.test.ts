import { describe, expect, it } from 'vitest';
import { kindOf, prefill } from './query';

describe('what a typed search is (the same reading as search_people)', () => {
  it('a mobile, with or without +91 and spaces', () => {
    expect(kindOf('98150 00001')).toBe('phone');
    expect(kindOf('+91 98150-00001')).toBe('phone');
  });
  it('Aadhaar last 4', () => expect(kindOf('4821')).toBe('aadhaar4'));
  it('a bank account: 9 to 18 digits that are not a mobile', () => {
    expect(kindOf('123456789012')).toBe('bank');
    expect(kindOf('1234567890')).toBe('bank');  // 10 digits starting 1: not a mobile
  });
  it('a GST number, any case', () => expect(kindOf('27abcpm4821k1zq')).toBe('gst'));
  it('a name: 3 or more letters', () => {
    expect(kindOf('Rahul')).toBe('name');
    expect(kindOf('Ram')).toBe('name');
  });
  it('an incomplete number or too few letters is not searched', () => {
    expect(kindOf('98150')).toBe('incomplete');
    expect(kindOf('12')).toBe('incomplete');
    expect(kindOf('Ra')).toBe('incomplete');
    expect(kindOf('   ')).toBe('empty');
  });
});

describe('what a search fills into "Lock a new person"', () => {
  it('a mobile goes to the mobile field', () => expect(prefill('98150 00001')).toEqual({ phone: '9815000001' }));
  it('a name to the name', () => expect(prefill(' Rahul  Mane ')).toEqual({ name: 'Rahul Mane' }));
  it('GST, bank and Aadhaar to theirs', () => {
    expect(prefill('27abcpm4821k1zq')).toEqual({ gst: '27ABCPM4821K1ZQ' });
    expect(prefill('1234 5678 9012')).toEqual({ bank: '123456789012' });
    expect(prefill('4821')).toEqual({ aadhaar4: '4821' });
  });
  it('nothing for an incomplete search', () => expect(prefill('98')).toEqual({}));
});
