# Database rule tests

645 checks in 12 groups, written with pgTAP. Each rule has a test that tries to break it. All pass on the test project (2026-12-21).
Last run: 2026-12-22, `RESULT: 645 passed, 0 failed`, with real test lathis present (each test empties the Saakh
tables inside its own rolled-back transaction). Deliberate code breaks were each caught, then undone:
- 2026-12-17: no expiry check, staff allowed to lock, full Aadhaar accepted.
- 2026-12-19: a photo file still in use made deletable; the full bank number sent to every lathi.
- 2026-12-19 (step 4): a right PIN letting a phone in without approval; an unknown mobile answered differently;
  5 wrong PINs not locking; a new phone not signing the old one out; PIN staff not counted toward 5; staff
  editing the lathi; a used join code shown again.

| File | What it checks |
|---|---|
| `00_runner.sql` | Test tooling: Google-style test accounts, lathis A and B (active), C (waiting), staff in A (joined with a real code), an admin; `tests.be('a')` to act as someone; `tests.run()`; `tests.make_login(email, password)` for the website's `@saakh.test` test logins |
| `10_access.sql` | Every table closed to the website; exactly the intended 42 functions open; no column keeps a full bank number and the bank key can't be read; every function pins its search path; the dropped extras are gone; the photo bucket rules |
| `15_validation.sql` | Phone, GST, Aadhaar (last 4 only), bank account (9-18 digits), name, site location and note (invisible, text-direction and control characters removed): every way of typing them wrong |
| `20_registration.sql` | Registering a lathi with Google; who is refused; approving and rejecting |
| `25_subscription.sql` | Works on the last paid day (India time), fully blocked the day after, owner and staff; others still see its locks; extending works at once |
| `30_staff.sql` | Join codes (6 digits from a secure random source, 10 minutes, one use, newest replaces older, the current code shown again), who cannot join, guessing limits, 5-staff cap, removal |
| `32_staff_pin.sql` | Staff without Google: the owner's PIN (stored only as bcrypt), the same answer for an unknown mobile and a wrong PIN, every try recorded, a right PIN only asking (with a 2-digit number the owner sees too), approval and Not them by this lathi's owner only, a new phone signing the old one out, Not them, requests running out, 5 wrong → 30 minutes, 10 → until a new PIN, per-phone and flood limits, removal, 5 staff across both kinds |
| `35_lathi_edit.sql` | The owner edits the lathi's name, owner name, mobile (a taken one refused) and city; other lathis see the change at once; staff, admin, waiting and expired lathis cannot |
| `40_search.sql` | Search by phone, GST, name, Aadhaar last 4 and bank account; who is never found; the hourly limit, one count per lathi (owner and staff together) |
| `45_person_page.sql` | The person page (only the last 4 bank digits, for everyone), editing a person (an empty bank field keeps it; remove on purpose), uploading, viewing and removing photos (including the real storage rules); who sees a photo: only after a search, check or open in the last day, own lathi's locks, the admin |
| `50_locking.sql` | The hourly limit on new locks per lathi; every locking case (new, same phone/GST/bank, possible match, conflict, mistaken entry, holds), unlocking, history, My locks, My unlocks (the Locked tab's Unlocked list, without mistakes) |
| `60_admin.sql` | Nobody else can run any admin action; every admin action works; settings validation (WhatsApp numbers must be mobiles); help number and hours; the users list and removing staff (never an owner or the admin); the activity log (locks, unlocks and admin actions); problems (wrong codes and PINs, the everyone-wide pauses, lathis at the search or lock limit); ending a sign-in (it stops at once, photo uploads too, for owners, staff and the admin; the admin can end an owner's or staff member's sign-ins); the admin log |
| `70_maintenance.sql` | The nightly job: old logs and PIN tries, expired staff requests, unused sign-ins, subscription states, the 3-year erase |

## Who can do what (what the tests prove)

| | Admin | Owner | Staff | Waiting / rejected lathi | Expired or unpaid lathi | Google account with no lathi | Not signed in |
|---|---|---|---|---|---|---|---|
| Register a lathi | – | – | – | – | – | ✅ | ❌ |
| Join as staff (with a code) | – | – | – | – | – | ✅ | ❌ |
| Sign in as staff with mobile + PIN (a phone session, then the owner approves) | – | – | – | – | – | ❌ (Google accounts use the code) | ✅ phone session |
| Search, open a person | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Check / lock / unlock own lock | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Edit a person they added (until another lathi locks) | – | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Add a missing photo to a person they locked | – | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Remove a person's photo (same rule as editing) | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| See a person's full bank number | ❌ nobody: only the last 4 and a scrambled check are kept | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| See photos | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| My locks and My unlocks | – | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Make staff codes and PINs, approve phones, list and remove staff | – | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Edit the lathi's details | – | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Approve, reject, set paid-until, remove a lathi | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Correct, hide, hold, erase a person; settings | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| List all users, remove a staff member's access, activity log, problems | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Read help contacts, help hours and the payment number | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

An expired or unpaid lathi still sees its own status (so the website can say "Subscription ended, call admin"),
and other lathis still see its locks.

## Run them

Test project only, never live. In the Supabase SQL editor, run the files in number order once, then:

```sql
select * from tests.run();                  -- all tests; prints only failures and a final count
select * from tests.run('t_50_locking');    -- one group
```

Every test runs in its own sub-transaction that is rolled back, so nothing stays behind.

## Not covered here

- Two "make a code" taps at the very same moment: `create_staff_code` now waits for its lathi's row (found in the browser,
  fixed in `20261219150512_staff_code_one_at_a_time.sql`); a single test transaction cannot fire two calls at once.
- Two lathis saving the same new person at the very same moment: the database has a guard (it joins the record
  that was saved first), but a single test transaction cannot run two things at once. To check later by firing
  two calls at once against the test project.
- Google sign-in itself (tests use Google-style accounts made directly in the database).

## Before going live

```sql
drop schema tests cascade;
drop extension pgtap;
```
