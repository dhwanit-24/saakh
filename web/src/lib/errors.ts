// The database raises errors as "saakh:<code>". This turns them into plain words, and says which
// field they belong to when there is one.

export type Explained = { message: string; field?: string };

const CODES: Record<string, Explained> = {
  invalid_phone: { field: 'phone', message: 'Enter a 10-digit mobile number.' },
  invalid_name: { message: 'Each name needs 2 to 100 letters.' },
  register_failed: { message: "Couldn't register this lathi. If it is already on Saakh, message Saakh." },
  already_registered: { message: 'This Google account already has a Saakh account.' },
  terms_outdated: { message: 'The terms or the Saakh rules have changed. Read them again and agree.' },
  email_not_confirmed: { message: 'Sign in with Google again, then try once more.' },
  admin_only: { message: 'Only the Saakh admin can do this.' },
  paid_until_required: { field: 'paid_until', message: 'Pick a date from today on.' },
  reason_required: { field: 'reason', message: 'Write why, so the owner knows.' },
  not_found: { message: 'This is no longer on Saakh. It may have just been changed; go back and look again.' },
  staff_full: { message: 'All 5 staff places are used. Remove someone to add another.' },
  conflict: { field: 'phone', message: 'That mobile number is already in use.' },
  request_expired: { message: 'This request ran out. Ask them to sign in again.' },
  master_only: { message: 'Only the owner can do this.' },
  not_member: { message: "You're no longer part of this lathi." },
  signed_out: { message: 'You were signed out. Sign in again.' },
  search_limit: { message: 'Your lathi has searched the most times Saakh allows in an hour. Try again a little later.' },
  lock_limit: { message: 'Your lathi has made the most new locks Saakh allows in an hour. Try again a little later.' },
  page_limit: { message: 'You have opened the most records Saakh allows in an hour. Try again a little later.' },
  invalid_gst: { field: 'gst', message: 'Enter the full 15-character GST number.' },
  aadhaar_last4_only: { field: 'aadhaar4', message: 'Only the last 4 digits of Aadhaar.' },
  invalid_bank_account: { field: 'bank', message: 'A bank account number is 9 to 18 digits.' },
  invalid_site_location: { field: 'site', message: 'Write the site in 2 to 200 letters.' },
  note_too_long: { field: 'note', message: 'Keep the note under 300 letters.' },
  already_locked: { message: 'Your lathi has already locked this person.' },
  record_on_hold: { message: "Saakh is checking this person's record. It can't be locked right now." },
  not_locked: { message: "Your lathi hasn't locked this person." },
  not_allowed: { message: "This can't be done from here." },
  invalid_setting: { message: 'Check the value and try again.' },
  invalid_status: { message: "That status can't be set." },
  invalid_date: { field: 'paid_until', message: 'Pick a date within the next 10 years.' },
  subscription_ended: { message: "Your lathi can't use Saakh right now. Open Saakh again to see why." },
  firm_inactive: { message: "Your lathi can't use Saakh right now. Open Saakh again to see why." },
};

const OFFLINE: Explained = { message: "You're offline or Saakh can't be reached. Check your internet and try again." };
const UNKNOWN: Explained = { message: 'Something went wrong. Try again.' };
const SLOW: Explained = { message: 'Saakh took too long to answer. Check your internet and try again.' };
const CAPTCHA: Explained = { message: "Couldn't check this phone. Try again." };

export function explain(err: unknown): Explained {
  if (!err) return UNKNOWN;
  if (err instanceof TypeError && /fetch|network/i.test(err.message)) return OFFLINE;
  const msg = typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : '';
  const code = /saakh:([a-z_]+)/.exec(msg)?.[1];
  if (code && CODES[code]) return CODES[code];
  // Supabase refused the bot-check token ("captcha verification process failed").
  if (/captcha/i.test(msg) || (err as { code?: unknown }).code === 'captcha_failed') return CAPTCHA;
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return OFFLINE;
  if (/TimeoutError|AbortError|timed out|aborted/i.test(msg)) return SLOW;
  return UNKNOWN;
}
