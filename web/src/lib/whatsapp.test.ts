import { describe, expect, it } from 'vitest';
import { waLink, waShare, fillMessage } from './whatsapp';

describe('WhatsApp links', () => {
  it('adds India\'s 91 to a 10-digit number and carries the message', () => {
    expect(waLink('9313884399', 'Hi there')).toBe('https://wa.me/919313884399?text=Hi%20there');
  });
  it('keeps a number that already has 91', () => {
    expect(waLink('+91 93138 84399', '')).toBe('https://wa.me/919313884399');
  });
  it('no number, no link', () => {
    expect(waLink('', 'Hi')).toBeNull();
    expect(waLink('12', 'Hi')).toBeNull();
  });
  it('a share link lets WhatsApp ask who to send it to', () => {
    expect(waShare('Code 482 917')).toBe('https://wa.me/?text=Code%20482%20917');
  });
  it('fills {lathi} and {phone} in the payment message', () => {
    expect(fillMessage('Renew {lathi} ({phone}).', 'Shree Ganesh', '9822041187')).toBe('Renew Shree Ganesh (98220 41187).');
  });
  it('still fills {firm} in a message saved before it was called {lathi}', () => {
    expect(fillMessage('Renew {firm}.', 'Shree Ganesh', '9822041187')).toBe('Renew Shree Ganesh.');
  });
});
