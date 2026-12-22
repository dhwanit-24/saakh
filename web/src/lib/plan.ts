import { showDate, todayIST } from './dates';

// The reminder on Home, from 15 days before "paid until" (product rule). After that day the plan-ended screen shows.
export function planReminder(daysLeft: number | null, paidUntil: string | null, today = todayIST()): string | null {
  if (daysLeft == null || !paidUntil || daysLeft < 0 || daysLeft > 15) return null;
  if (daysLeft === 0) return 'Your plan ends today';
  const on = showDate(paidUntil, today);
  return daysLeft === 1 ? `Your plan ends tomorrow, on ${on}` : `Your plan ends in ${daysLeft} days, on ${on}`;
}
