import { normPhone, showPhone } from './phone';

// A WhatsApp chat link with a ready message. Indian 10-digit numbers get 91 in front.
export function waLink(number: string, text: string): string | null {
  const d = normPhone(number);
  if (!/^[6-9][0-9]{9}$/.test(d)) return null;
  return `https://wa.me/91${d}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

// No number: WhatsApp opens and asks who to send the message to.
export const waShare = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

// The payment message setting uses {lathi} (older saved text: {firm}) and {phone}.
export const fillMessage = (template: string, lathi: string, phone: string) =>
  template.replaceAll('{lathi}', lathi).replaceAll('{firm}', lathi).replaceAll('{phone}', showPhone(phone));
