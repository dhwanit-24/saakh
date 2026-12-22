-- Every field refuses bad input, and tidies up harmless differences in how people type.

create or replace function tests.t_15_validation() returns setof text language plpgsql as $t$
begin
  -- Phone: Indian mobiles only, however they are typed
  return next is(private.norm_phone('+91 98150 00001'), '9815000001', 'phone: +91 and spaces are removed');
  return next is(private.norm_phone('098150-00001'), '9815000001', 'phone: a leading 0 and dashes are removed');
  return next is(private.norm_phone('919815000001'), '9815000001', 'phone: 91 in front is removed');
  return next throws_ok($$select private.valid_phone('5815000001')$$, 'P0001', 'saakh:invalid_phone', 'phone: must start with 6-9');
  return next throws_ok($$select private.valid_phone('981500000')$$, 'P0001', 'saakh:invalid_phone', 'phone: 9 digits is too short');
  return next throws_ok($$select private.valid_phone('98150000011')$$, 'P0001', 'saakh:invalid_phone', 'phone: 11 digits is too long');
  return next throws_ok($$select private.valid_phone('98150abcde')$$, 'P0001', 'saakh:invalid_phone', 'phone: letters are refused');
  return next throws_ok($$select private.valid_phone(null)$$, 'P0001', 'saakh:invalid_phone', 'phone: it cannot be empty');

  -- GST
  return next is(private.valid_gst(' 27abcde1234f1z5 '), '27ABCDE1234F1Z5', 'GST: case and spaces are tidied');
  return next is(private.valid_gst(''), null, 'GST: empty means none');
  return next throws_ok($$select private.valid_gst('27ABCDE1234F1Y5')$$, 'P0001', 'saakh:invalid_gst', 'GST: a wrong format is refused');

  -- Aadhaar: only ever the last 4 digits
  return next is(private.valid_aadhaar4(' 1234 '), '1234', 'Aadhaar: 4 digits are accepted');
  return next is(private.valid_aadhaar4(''), null, 'Aadhaar: empty means none');
  return next throws_ok($$select private.valid_aadhaar4('123456789012')$$, 'P0001', 'saakh:aadhaar_last4_only', 'Aadhaar: a full 12-digit number is refused');
  return next throws_ok($$select private.valid_aadhaar4('1234 5678 9012')$$, 'P0001', 'saakh:aadhaar_last4_only', 'Aadhaar: also when typed with spaces');
  return next throws_ok($$select private.valid_aadhaar4('123')$$, 'P0001', 'saakh:aadhaar_last4_only', 'Aadhaar: 3 digits are refused');
  return next throws_ok($$select private.valid_aadhaar4('12a4')$$, 'P0001', 'saakh:aadhaar_last4_only', 'Aadhaar: letters are refused');

  -- Bank account: 9 to 18 digits
  return next is(private.valid_bank('1234 5678-9012'), '123456789012', 'bank: spaces and dashes are removed');
  return next is(private.valid_bank(''), null, 'bank: empty means none');
  return next is(private.valid_bank('123456789'), '123456789', 'bank: 9 digits is the shortest allowed');
  return next is(private.valid_bank('123456789012345678'), '123456789012345678', 'bank: 18 digits is the longest allowed');
  return next throws_ok($$select private.valid_bank('12345678')$$, 'P0001', 'saakh:invalid_bank_account', 'bank: 8 digits is too short');
  return next throws_ok($$select private.valid_bank('1234567890123456789')$$, 'P0001', 'saakh:invalid_bank_account', 'bank: 19 digits is too long');
  return next throws_ok($$select private.valid_bank('SBIN00123456')$$, 'P0001', 'saakh:invalid_bank_account', 'bank: letters (an IFSC by mistake) are refused');
  return next is(private.bank_fingerprint('1234 5678-9012'), private.bank_fingerprint('123456789012'), 'bank check: spaces and dashes give the same scrambled check');
  return next ok(private.bank_fingerprint('123456789012') ~ '^[0-9a-f]{64}$', 'bank check: 64 scrambled characters');
  return next ok(position('123456789012' in private.bank_fingerprint('123456789012')) = 0, 'bank check: the number itself is not in it');
  return next isnt(private.bank_fingerprint('123456789012'), private.bank_fingerprint('123456789013'), 'bank check: a different number gives a different check');
  return next is(private.bank_fingerprint(''), null, 'bank check: no number, no check');
  return next isnt(private.bank_fingerprint('123456789012'), encode(extensions.digest('123456789012', 'sha256'), 'hex'),
    'bank check: it uses a secret key, so it is not a plain hash anyone could rebuild');

  -- Names
  return next is(private.valid_name('  Ravi   Kumar  '), 'Ravi Kumar', 'name: extra spaces are tidied');
  return next throws_ok($$select private.valid_name('R')$$, 'P0001', 'saakh:invalid_name', 'name: one letter is too short');
  return next throws_ok($$select private.valid_name(repeat('a', 101))$$, 'P0001', 'saakh:invalid_name', 'name: over 100 letters is too long');
  return next throws_ok($$select private.valid_name(null)$$, 'P0001', 'saakh:invalid_name', 'name: it cannot be empty');
  return next is(private.valid_name(E'Ra\u200Bvi\u202E'), 'Ravi', 'name: invisible and text-direction characters are removed');
  return next throws_ok($$select private.valid_name(E'\u200B\u200B\u200B')$$, 'P0001', 'saakh:invalid_name', 'name: an invisible name is refused');
  return next throws_ok($$select private.valid_name('...')$$, 'P0001', 'saakh:invalid_name', 'name: needs a letter or digit');
  return next throws_ok($$select private.valid_name(E'Ravi\u0007')$$, 'P0001', 'saakh:invalid_name', 'name: control characters are refused');
  return next is(private.valid_name('राम'), 'राम', 'name: Devanagari names are fine');

  -- Site location (optional)
  return next is(private.valid_place('  Plot 4,   Hadapsar '), 'Plot 4, Hadapsar', 'site: extra spaces are tidied');
  return next is(private.valid_place('   '), null, 'site: blank means none');
  return next throws_ok($$select private.valid_place('X')$$, 'P0001', 'saakh:invalid_site_location', 'site: one letter is too short');
  return next throws_ok($$select private.valid_place(repeat('a', 201))$$, 'P0001', 'saakh:invalid_site_location', 'site: over 200 letters is too long');

  -- Notes (optional)
  return next is(private.valid_note('   '), null, 'note: blank means none');
  return next is(char_length(private.valid_note(repeat('n', 300))), 300, 'note: 300 letters is allowed');
  return next throws_ok($$select private.valid_note(repeat('n', 301))$$, 'P0001', 'saakh:note_too_long', 'note: 301 letters is too long');
  return next is(private.valid_note(E'Paid \u202Eetal\u200B sir\uFEFF'), 'Paid etal sir', 'note: invisible and text-direction characters are removed');
  return next is(private.valid_note(E'line one\nline two'), E'line one\nline two', 'note: a new line is kept');
  return next is(private.valid_note(E'a\tb\x07c\rd'), 'a bcd', 'note: a tab becomes a space, other control characters go');
  return next is(private.valid_note(E'\u200B\u202E'), null, 'note: only invisible characters means no note');
  return next is(private.valid_note(E' \n \u200B\n '), null, 'note: only spaces and new lines means no note');
  return next is(private.valid_note(E'a\u061Cb\u0085c\u00ADd\u2028e'), 'abcde', 'note: a text-direction mark, C1 controls, soft hyphens and line separators go');
  return next is(private.valid_name(E'Ram\u00ADesh'), 'Ramesh', 'name: a hidden soft hyphen is removed');
  return next throws_ok($$select private.valid_name(E'\u3164\u3164\u3164')$$, 'P0001', 'saakh:invalid_name', 'name: blank-looking filler letters are refused');
end $t$;
