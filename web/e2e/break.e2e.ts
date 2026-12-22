import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { freshName, isPhone, statePath, type Who } from './helpers';
import { todayIST } from '../src/lib/dates';

// Trying to break Saakh: every test makes its own new customers, then pushes on one rule.
// Any crash (an uncaught error in the page) or an unexpected alert pop-up fails the test.
// Run: npx.cmd playwright test e2e/break.e2e.ts --headed

const test = base.extend<{ open: (who: Who | 'visitor') => Promise<Page> }>({
  open: async ({ browser }, use, info) => {
    const errors: string[] = [];
    const contexts: BrowserContext[] = [];
    await use(async who => {
      const ctx = await browser.newContext({ ...info.project.use, ...(who === 'visitor' ? {} : { storageState: statePath(who) }) });
      contexts.push(ctx);
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${who}: the page crashed: ${e.message}`));
      p.on('dialog', d => { errors.push(`${who}: an unexpected pop-up: "${d.message()}"`); d.dismiss().catch(() => {}); });
      return p;
    });
    for (const c of contexts) await c.close();
    expect(errors, 'the page must never crash or run injected script').toEqual([]);
  },
});

// New mobiles for every customer, never the same twice in a run.
let n = 0;
const mobile = () => `97${String(Date.now() + 7919 * ++n).slice(-8)}`;
const letters = (digits: string) => digits.split('').map(d => 'abcdefghij'[+d]).join('').toUpperCase();
const gstFor = (m: string) => `27${letters(m.slice(-5))}${m.slice(-4)}F1Z5`;

type Person = { name: string; phone: string; a4?: string; gst?: string; bank?: string; site?: string; note?: string };
const person = (first: string, extra: Partial<Person> = {}): Person => {
  const phone = mobile();
  return { name: freshName(first, phone), phone, a4: phone.slice(-4), ...extra };
};

async function lockNew(p: Page, x: Person): Promise<string> {
  await p.goto('/lock-new');
  await fill(p, x);
  await p.getByRole('button', { name: 'Check and lock' }).click();
  if (!x.a4 && !x.gst && !x.bank) await p.getByRole('button', { name: 'Lock without them' }).click();
  await expect(p.getByText(/^Locked\./).first()).toBeVisible();
  await expect(p).toHaveURL(/\/person\/[0-9a-f-]{36}$/);
  return p.url().split('/person/')[1];
}

async function fill(p: Page, x: Partial<Person>) {
  if (x.name !== undefined) await p.getByLabel('Full name').fill(x.name);
  if (x.phone !== undefined) await p.getByLabel('Mobile number').fill(x.phone);
  if (x.a4 !== undefined) await p.getByLabel('Aadhaar, last 4 digits').fill(x.a4);
  if (x.gst !== undefined) await p.getByLabel('GST number').fill(x.gst);
  if (x.bank !== undefined) await p.getByLabel('Bank account number').fill(x.bank);
  if (x.site !== undefined) await p.getByLabel('Site location').fill(x.site);
  if (x.note !== undefined) await p.getByLabel('Note for other lathis').fill(x.note);
}

const status = (p: Page) => p.getByRole('region', { name: 'Status' });

async function openRecord(p: Page, id: string) {
  await p.goto(`/person/${id}`);
  await expect(status(p)).toBeVisible();
}

async function lockThis(p: Page, id: string, note = '') {
  await openRecord(p, id);
  await p.getByRole('button', { name: 'Lock this person' }).click();
  if (note) await p.getByRole('dialog').getByLabel('Note for other lathis').fill(note);
  await p.getByRole('dialog').getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(p.getByRole('dialog')).toHaveCount(0);
}

async function unlock(p: Page, id: string, why: 'Paid back' | 'Added by mistake' | 'Other', note = '') {
  await openRecord(p, id);
  await p.getByRole('button', { name: 'Unlock' }).click();
  const d = p.getByRole('dialog');
  await d.getByText(why, { exact: true }).click();
  if (note) await d.getByLabel('Note').fill(note);
  await d.getByRole('button', { name: 'Unlock' }).click();
  await expect(p.getByRole('dialog')).toHaveCount(0);
}

async function searchFor(p: Page, q: string) {
  await p.goto(`/check?q=${encodeURIComponent(q)}`);
  await expect(p.getByText(/found|No locks for|Type the full/).first()).toBeVisible();
}

// ---------------------------------------------------------------------------------- locks between lathis

test('A locks, B locks, A unlocks: B\'s lock stays', async ({ open }) => {
  const a = await open('ownerA'), b = await open('ownerB');
  const x = person('Kiran', { note: 'Took 50 plates.' });
  const id = await lockNew(a, x);
  await lockThis(b, id, 'Rent unpaid for 2 months.');
  await openRecord(a, id);
  await expect(status(a)).toContainText('Locked by 2 lathis');

  await unlock(a, id, 'Paid back', 'Paid in full');
  await expect(status(a)).toContainText('Locked by 1 lathi');
  await expect(a.getByRole('heading', { name: 'Your lock' })).toHaveCount(0);
  await expect(a.getByRole('button', { name: /Test Lathi B/ })).toBeVisible();

  await openRecord(b, id);
  await expect(status(b)).toContainText('Locked by 1 lathi');
  await expect(b.getByRole('heading', { name: 'Your lock' })).toBeVisible();
  await expect(b.getByText('paid back').first()).toBeVisible();

  await a.goto('/locked');
  await expect(a.locator('.row', { hasText: x.name })).toHaveCount(0);
  await a.goto('/locked?view=unlocked');
  await expect(a.locator('.row', { hasText: x.name }).getByText('Paid back')).toBeVisible();
  await b.goto('/locked');
  await expect(b.locator('.row', { hasText: x.name })).toBeVisible();
});

test('B unlocks first, then A: only then does everyone see "Paid back"', async ({ open }) => {
  const a = await open('ownerA'), b = await open('ownerB');
  const id = await lockNew(a, person('Suraj'));
  await lockThis(b, id);
  await unlock(b, id, 'Other', 'Settled outside');
  await openRecord(a, id);
  await expect(status(a)).toContainText('Locked by 1 lathi');
  await unlock(a, id, 'Paid back');
  await openRecord(b, id);
  await expect(status(b)).toContainText('Paid back');
});

test('"Added by mistake" takes the person out for everyone, and the number can be used again', async ({ open }) => {
  const a = await open('ownerA'), b = await open('ownerB');
  const x = person('Prakash');
  const id = await lockNew(a, x);
  await unlock(a, id, 'Added by mistake');
  await searchFor(b, x.phone);
  await expect(b.getByText(/No locks for/)).toBeVisible();
  await a.goto('/locked?view=unlocked');
  await expect(a.locator('.row', { hasText: x.name })).toHaveCount(0);

  const id2 = await lockNew(b, { ...x, name: freshName('Prakashrao', x.phone) });
  await expect(b.getByText('Test Lathi B').first()).toBeVisible(); // "Added by" is now B
  expect(id2).toBeTruthy();
});

test('a lathi cannot lock the same person twice', async ({ open }) => {
  const a = await open('ownerA');
  const x = person('Nilesh');
  const id = await lockNew(a, x);
  await a.goto('/lock-new');
  await fill(a, { ...x, name: freshName('Nileshbhai', x.phone) });
  await a.getByRole('button', { name: 'Check and lock' }).click();
  await expect(a.getByText('Your lathi has locked them already.')).toBeVisible();
  await expect(a.getByRole('button', { name: 'Open record to lock' })).toHaveCount(0);
  await a.goto(`/person/${id}/lock`);
  await expect(a).toHaveURL(new RegExp(`/person/${id}$`));
  await expect(a.getByRole('button', { name: 'Lock this person' })).toHaveCount(0);
  await expect(a.getByRole('button', { name: 'Unlock' })).toBeVisible();
});

test('the same GST or bank account under a new mobile is caught', async ({ open }) => {
  const a = await open('ownerA'), b = await open('ownerB');
  const x = person('Vinod');
  x.gst = gstFor(x.phone); x.bank = `${x.phone}55`;
  const id = await lockNew(a, x);

  await b.goto('/lock-new');
  await fill(b, { name: 'Vinod Other', phone: mobile(), gst: x.gst.toLowerCase() });
  await b.getByRole('button', { name: 'Check and lock' }).click();
  await expect(b.getByRole('heading', { name: 'Already in Saakh' })).toBeVisible();
  await b.getByRole('button', { name: 'Change the details' }).click();
  await fill(b, { gst: '', bank: `${x.bank.slice(0, 4)} ${x.bank.slice(4, 8)}-${x.bank.slice(8)}`, note: 'Took 20 jacks.' });
  await b.getByRole('button', { name: 'Check and lock' }).click();
  await expect(b.getByText('This bank account already belongs to this person.')).toBeVisible();
  await b.getByRole('button', { name: 'Open record to lock' }).click();
  await expect(b).toHaveURL(new RegExp(`/person/${id}/lock$`));
  await expect(b.getByRole('dialog').getByLabel('Note for other lathis')).toHaveValue('Took 20 jacks.');
  await b.getByRole('dialog').getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(status(b)).toContainText('Locked by 2 lathis');
});

test('same Aadhaar last 4 and a similar name: compare, then lock as a different person', async ({ open }) => {
  const a = await open('ownerA'), b = await open('ownerB');
  const x = person('Mahendra');
  const id = await lockNew(a, x);
  await b.goto('/lock-new');
  await fill(b, { name: x.name, phone: mobile(), a4: x.a4 });
  await b.getByRole('button', { name: 'Check and lock' }).click();
  await expect(b.getByText('This may be the same person')).toBeVisible();
  await b.getByRole('button', { name: 'No, someone else. Lock as new' }).click();
  await expect(b).toHaveURL(/\/person\//);
  expect(b.url()).not.toContain(id);
  await expect(status(b)).toContainText('Locked by 1 lathi');
});

test('editing closes once another lathi locks; others can never edit', async ({ open }) => {
  const a = await open('ownerA'), b = await open('ownerB');
  const id = await lockNew(a, person('Rohit'));
  await openRecord(a, id);
  await expect(a.getByRole('link', { name: 'Edit' })).toBeVisible();
  await b.goto(`/person/${id}/edit`);
  await expect(b).toHaveURL(new RegExp(`/person/${id}$`));
  await lockThis(b, id);
  await openRecord(a, id);
  await expect(a.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await a.goto(`/person/${id}/edit`);
  await expect(a).toHaveURL(new RegExp(`/person/${id}$`));
});

test('unlock, then lock again: the history keeps every step', async ({ open }) => {
  const a = await open('ownerA');
  const id = await lockNew(a, person('Sachin', { note: 'First time.' }));
  await unlock(a, id, 'Other', 'Settled in cash');
  await lockThis(a, id, 'Did it again.');
  await expect(status(a)).toContainText('Locked by 1 lathi');
  await expect(a.locator('.row.ev')).toHaveCount(3);
  await expect(a.getByText('Settled in cash')).toBeVisible();
});

test('every way of searching finds the person', async ({ open }) => {
  const a = await open('ownerA'), b = await open('ownerB');
  const x = person('Dnyanesh');
  x.gst = gstFor(x.phone); x.bank = `${x.phone}77`;
  await lockNew(a, x);
  for (const q of [x.phone, `+91 ${x.phone.slice(0, 5)} ${x.phone.slice(5)}`, x.gst.toLowerCase(), x.bank, x.name.split(' ')[1].toLowerCase()]) {
    await searchFor(b, q);
    await expect(b.locator('.row', { hasText: x.name }).first()).toBeVisible();
  }
  await searchFor(b, x.a4!);
  await expect(b.getByText(/found|No locks for/).first()).toBeVisible();
});

// ---------------------------------------------------------------------------------- bad input

test('the lock form refuses bad input and keeps what was typed', async ({ open }) => {
  const a = await open('ownerA');
  await a.goto('/lock-new');
  await a.getByRole('button', { name: 'Check and lock' }).click();
  await expect(a.getByText("Enter the customer's full name.")).toBeVisible();
  await expect(a.getByText('Enter a 10-digit mobile number.')).toBeVisible();

  // Only each field's own format can be typed: no letters in the mobile, GST letter/digit places kept
  await fill(a, { name: 'R', phone: '9815x00001234', gst: 'ab27cde', bank: '12a34-5', site: 'x', a4: '12' });
  await expect(a.getByLabel('Mobile number')).toHaveValue('9815000012');
  await expect(a.getByLabel('GST number')).toHaveValue('27CDE');
  await expect(a.getByLabel('Bank account number')).toHaveValue('12345');
  await expect(a.getByText('10 / 10')).toBeVisible(); // the counter under the mobile field
  await fill(a, { phone: '58150 00001' });
  await a.getByRole('button', { name: 'Check and lock' }).click();
  for (const msg of ["Enter the customer's full name.", 'Enter a 10-digit mobile number.', 'Enter the full 15-character GST number.',
    'A bank account number is 9 to 18 digits.', 'Write the site in 2 to 200 letters.', 'Only the last 4 digits of Aadhaar.']) {
    await expect(a.getByText(msg)).toBeVisible();
  }
  await expect(a).toHaveURL(/lock-new/);

  await a.getByLabel('Aadhaar, last 4 digits').fill('');
  await a.getByLabel('Aadhaar, last 4 digits').pressSequentially('123456789012');
  expect((await a.getByLabel('Aadhaar, last 4 digits').inputValue()).length).toBeLessThanOrEqual(4);
  await a.getByLabel('Note for other lathis').fill('n'.repeat(400));
  expect((await a.getByLabel('Note for other lathis').inputValue()).length).toBeLessThanOrEqual(300);

  // Fixed: a mobile with +91, spaces and a dash, a GST in small letters with spaces
  const m = mobile();
  const g = gstFor(m);
  await fill(a, { name: freshName('Tushar', m), phone: `+91 ${m.slice(0, 5)}-${m.slice(5)}`, a4: m.slice(-4), gst: ` ${g.toLowerCase().slice(0, 7)} ${g.toLowerCase().slice(7)} `, bank: '', site: 'Baner, Pune', note: 'Fine now.' });
  await a.getByRole('button', { name: 'Check and lock' }).click();
  await expect(a).toHaveURL(/\/person\//);
  await expect(a.getByText(`${m.slice(0, 5)} ${m.slice(5)}`).first()).toBeVisible();
  await expect(a.getByText(g)).toBeVisible();
});

test('script tags and other languages are shown as plain text, never run', async ({ open }) => {
  const a = await open('ownerA'), b = await open('ownerB');
  const id = await lockNew(a, person('X', { name: '<img src=x onerror=alert(1)> Raju', note: '<script>alert("hacked")</script>' }));
  await expect(a.getByRole('heading', { name: '<img src=x onerror=alert(1)> Raju' })).toBeVisible();
  await expect(a.getByText('<script>alert("hacked")</script>').first()).toBeVisible();
  await openRecord(b, id);
  await expect(b.getByText('<script>alert("hacked")</script>').first()).toBeVisible();

  const hindi = person('X', { name: 'राहुल पवार' });
  await lockNew(a, hindi);
  await searchFor(b, hindi.phone);
  await expect(b.locator('.row', { hasText: 'राहुल पवार' }).first()).toBeVisible();
});

test('odd searches never break the page', async ({ open }) => {
  const b = await open('ownerB');
  await b.goto('/check');
  const box = b.getByLabel('Phone, name, GST, bank or Aadhaar last 4');
  for (const q of ["' OR 1=1 --", '%', '_ _ _', 'a'.repeat(500), '😀😀😀', '98150', 'ra', '<b>bold</b>', '   ', '0000000000']) {
    await box.fill(q);
    await box.press('Enter');
    await expect(b.getByText(/found|No locks for|Type the full|Type a phone/).first()).toBeVisible();
  }
  await box.fill('r%a%h');
  await box.press('Enter');
  await expect(b.getByText(/No locks for/)).toBeVisible(); // "%" is a plain letter, never "match anything"
});

test('double clicks never lock or unlock twice', async ({ open }) => {
  const a = await open('ownerA');
  const x = person('Ajinkya');
  await a.goto('/lock-new');
  await fill(a, x);
  await a.getByRole('button', { name: 'Check and lock' }).dblclick();
  await expect(a).toHaveURL(/\/person\//);
  const id = a.url().split('/person/')[1];
  await searchFor(a, x.phone);
  await expect(a.getByText('1 person found')).toBeVisible();

  await openRecord(a, id);
  await expect(a.locator('.row.ev')).toHaveCount(1);
  await a.getByRole('button', { name: 'Unlock' }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Unlock' }).dblclick();
  await expect(a.getByRole('dialog')).toHaveCount(0);
  await expect(a.getByText("Your lathi hasn't locked this person.")).toHaveCount(0);
  await expect(a.locator('.row.ev')).toHaveCount(2);
});

test('a file that is not a photo is refused; a very large photo is shrunk and saved', async ({ open }) => {
  const a = await open('ownerA'), b = await open('ownerB');
  await a.goto('/lock-new');
  await a.setInputFiles('#photo-pick', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a photo') });
  await expect(a.getByText("That file isn't a photo.")).toBeVisible();
  await a.setInputFiles('#photo-pick', { name: 'fake.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not really a jpeg') });
  await expect(a.getByText("That file isn't a photo.")).toBeVisible();
  await expect(a.getByRole('button', { name: 'Remove' })).toHaveCount(0);

  // A 4000 x 3000 camera-size photo, drawn in the browser
  const big = await a.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 4000; c.height = 3000;
    const g = c.getContext('2d')!;
    for (let i = 0; i < 3000; i++) { g.fillStyle = `hsl(${i % 360} 60% ${30 + (i % 40)}%)`; g.fillRect((i * 97) % 4000, (i * 53) % 3000, 120, 90); }
    const blob: Blob = await new Promise(r => c.toBlob(x => r(x!), 'image/jpeg', 0.95));
    return await new Promise<string>(r => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(blob); });
  });
  const bytes = Buffer.from(big, 'base64');
  expect(bytes.length).toBeGreaterThan(1_000_000);
  await a.setInputFiles('#photo-pick', { name: 'camera.jpg', mimeType: 'image/jpeg', buffer: bytes });
  await expect(a.getByRole('button', { name: 'Remove' })).toBeVisible();
  await expect(a.getByText("That file isn't a photo.")).toHaveCount(0);
  const x = person('Omkar');
  await fill(a, x);
  await a.getByRole('button', { name: 'Check and lock' }).click();
  await expect(a.getByText('Locked. Other lathis now see your lock.')).toBeVisible();
  const id = a.url().split('/person/')[1];
  await openRecord(b, id);
  await expect(b.locator('.avatar.lg img')).toBeVisible();
});

test('losing the internet while locking keeps the form, and it works once back', async ({ open }) => {
  const a = await open('ownerA');
  const x = person('Harish');
  await a.goto('/lock-new');
  await fill(a, x);
  await a.context().setOffline(true);
  await a.getByRole('button', { name: 'Check and lock' }).click();
  await expect(a.getByText(/offline or Saakh can't be reached/)).toBeVisible();
  await expect(a.getByLabel('Full name')).toHaveValue(x.name);
  await a.context().setOffline(false);
  await a.getByRole('button', { name: 'Check and lock' }).click();
  await expect(a.getByText('Locked. Other lathis now see your lock.')).toBeVisible();
});

test('a server call that never answers gives up and says so; the next try works', async ({ open }) => {
  test.setTimeout(90_000);
  const a = await open('ownerA');
  const x = person('Kailas');
  await a.route('**/rest/v1/rpc/check_person', () => { /* swallowed: no answer ever comes */ });
  await a.goto('/lock-new');
  await fill(a, x);
  await a.getByRole('button', { name: 'Check and lock' }).click();
  await expect(a.getByRole('button', { name: 'Checking…' })).toBeVisible();
  await expect(a.getByText('Saakh took too long to answer.', { exact: false })).toBeVisible({ timeout: 40_000 });
  await expect(a.getByRole('button', { name: 'Check and lock' })).toBeEnabled();
  await a.unroute('**/rest/v1/rpc/check_person');
  await a.getByRole('button', { name: 'Check and lock' }).click();
  await expect(a.getByText('Locked. Other lathis now see your lock.')).toBeVisible();
});

// ---------------------------------------------------------------------------------- addresses and who may go where

test('wrong addresses never crash', async ({ open }) => {
  const a = await open('ownerA');
  await a.goto('/person/00000000-0000-0000-0000-000000000000');
  await expect(a.getByText("This record isn't on Saakh any more")).toBeVisible();
  await a.goto('/person/not-a-real-id');
  await expect(a.getByText(/isn't on Saakh any more|Couldn't load this record/)).toBeVisible();
  const id = await lockNew(a, person('Ganpat'));
  await a.goto(`/person/${id}/lathi/00000000-0000-0000-0000-000000000000`);
  await expect(a.getByRole('dialog')).toContainText('No lock now');
  await a.goto('/this/does/not/exist');
  await expect(a).toHaveURL(/\/home$/);
  await a.goto('/locked?view=nonsense');
  await expect(a.getByRole('link', { name: /^Locked/ }).first()).toBeVisible();
});

test('everyone stays on their own side', async ({ open }) => {
  const v = await open('visitor');
  for (const url of ['/check', '/locked', '/lock-new', '/admin/records', '/person/00000000-0000-0000-0000-000000000000']) {
    await v.goto(url);
    await expect(v).toHaveURL(/\/sign-in$/);
  }
  const b = await open('ownerB');
  for (const url of ['/admin', '/admin/users', '/admin/settings', '/register', '/join']) {
    await b.goto(url);
    await expect(b).toHaveURL(/\/home$/);
  }
  const admin = await open('admin');
  for (const url of ['/check', '/lock-new', '/locked', '/lathi']) {
    await admin.goto(url);
    await expect(admin).toHaveURL(/\/admin\//);
  }
});

test('staff can look but never lock, unlock or edit', async ({ open }) => {
  const a = await open('ownerA');
  // Leftover test staff from a run that stopped half-way
  await a.goto('/lathi');
  await expect(a.locator('.row', { hasText: 'Test Staff P' })).toBeVisible();
  for (let left = a.locator('.row', { hasText: /Breakstaff|Break Test Staff/ }); await left.count(); ) {
    await left.first().click();
    await a.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await a.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(a.getByRole('dialog')).toHaveCount(0);
    await a.reload();
    await expect(a.locator('.row', { hasText: 'Test Staff P' })).toBeVisible();
  }

  const id = await lockNew(a, person('Balu'));
  const staffPhone = mobile();
  const staffName = freshName('Breakstaff', staffPhone);
  try {
    await a.goto('/lathi/add-staff');
    await a.getByRole('button', { name: /They don't have Google/ }).click();
    await a.getByLabel('Staff name').fill(staffName);
    await a.getByLabel('Their mobile number').fill(staffPhone);
    await a.getByRole('button', { name: 'Make PIN' }).click();
    const pin = (await a.locator('.figure-code').innerText()).replace(/\D/g, '');
    await a.getByRole('button', { name: 'Done' }).click();

    const s = await open('visitor');
    await s.goto('/staff');
    await s.getByLabel('Your mobile number').fill(staffPhone);
    await s.getByLabel('Digit 1').click();
    await s.keyboard.type('000000');
    await s.getByRole('button', { name: 'Sign in' }).click();
    await expect(s.getByText('Wrong mobile number or PIN.')).toBeVisible();
    await expect(s.getByLabel('Digit 1')).toHaveValue(''); // the wrong PIN is cleared, ready to type again
    await s.keyboard.type(pin);
    await s.getByRole('button', { name: 'Sign in' }).click();
    await expect(s.getByText('Mobile and PIN are right')).toBeVisible();
    await a.goto('/home');
    await a.getByRole('button', { name: 'Approve' }).first().click(); // opens the popup with the 2-digit number
    await a.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(s.getByRole('heading', { name: /Namaste/ })).toBeVisible({ timeout: 30_000 });

    await openRecord(s, id);
    await expect(s.getByRole('button', { name: /Lock this person|Unlock/ })).toHaveCount(0);
    await expect(s.getByRole('link', { name: 'Edit' })).toHaveCount(0);
    for (const tail of ['lock', 'unlock', 'edit']) {
      await s.goto(`/person/${id}/${tail}`);
      await expect(s).toHaveURL(new RegExp(`/person/${id}$`));
    }
    await s.goto('/lock-new');
    await expect(s).toHaveURL(/\/home$/);
    for (const url of ['/lathi/add-staff', '/lathi/edit']) {
      await s.goto(url);
      await expect(s).toHaveURL(/\/lathi$/);
    }
    await s.goto('/admin/users');
    await expect(s).toHaveURL(/\/home$/);
  } finally {
    await a.goto('/lathi');
    await expect(a.locator('.row', { hasText: 'Test Staff P' })).toBeVisible(); // the staff list has loaded
    const row = a.locator('.row', { hasText: staffName });
    if (await row.count()) {
      await row.click();
      await a.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
      await a.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
      await expect(a.getByText(`${staffName} removed`)).toBeVisible();
    }
  }
});

test('staff sign-in refuses when the security check can\'t load', async ({ open }) => {
  const v = await open('visitor');
  let blocked = 0;
  const signups: string[] = [];
  await v.route('**/challenges.cloudflare.com/**', r => { blocked++; return r.abort(); });
  v.on('request', r => { if (r.url().includes('/auth/v1/signup')) signups.push(r.url()); });
  await v.goto('/staff');
  await expect.poll(() => blocked).toBeGreaterThan(0); // the page tried to load the check
  const before = blocked;
  await v.getByLabel('Your mobile number').fill(mobile());
  await v.getByLabel('Digit 1').click();
  await v.keyboard.type('123456');
  await v.getByRole('button', { name: 'Sign in' }).click();
  await expect.poll(() => blocked).toBeGreaterThan(before); // Sign in itself asked for the check again
  await expect(v.getByText("Couldn't load the security check", { exact: false })).toBeVisible();
  await v.waitForTimeout(1500);
  expect(signups, 'no phone session is even asked for without the security check').toEqual([]);
  const saved = await v.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('sb-') && k.includes('auth-token')));
  expect(saved, 'no phone session is made without the security check').toEqual([]);
});

test('the back button and refresh keep you in place', async ({ open }) => {
  const a = await open('ownerA'), b = await open('ownerB');
  const id = await lockNew(a, person('Shankar'));
  await openRecord(b, id);
  await b.getByRole('button', { name: /Test Lathi A/ }).click();
  await expect(b).toHaveURL(/\/lathi\//);
  await b.reload();
  await expect(b.getByRole('dialog')).toContainText('Test Lathi A');
  await b.goBack();
  await expect(b).toHaveURL(new RegExp(`/person/${id}$`));
  await expect(b.getByRole('dialog')).toHaveCount(0);

  await a.goBack(); // the lock form was replaced by the record, so back never sends it twice
  await expect(a).not.toHaveURL(/lock-new/);
});

// ---------------------------------------------------------------------------------- admin

test('admin: remove a wrong lock and restore it; hold a record; erase it', async ({ open }, info) => {
  const a = await open('ownerA'), b = await open('ownerB'), admin = await open('admin');
  const x = person('Vasant');
  const id = await lockNew(a, x);
  await lockThis(b, id);
  const find = async (q: string) => {
    await admin.goto(`/admin/records?q=${q}`);
    await expect(admin.getByRole('heading', { level: 2, name: x.name })).toBeVisible();
  };
  const reasoned = async (button: string, confirm: string, toast: string) => {
    await admin.getByRole('button', { name: button, exact: true }).first().click();
    await admin.getByRole('dialog').getByLabel('Reason').fill('Break test');
    await admin.getByRole('dialog').getByRole('button', { name: confirm }).click();
    await expect(admin.getByText(toast)).toBeVisible();
  };

  await find(x.phone);
  await admin.locator('tr, .row.ev', { hasText: 'Test Lathi B' }).getByRole('button', { name: 'Remove lock' }).click();
  await admin.getByRole('dialog').getByLabel('Reason').fill('Break test');
  await admin.getByRole('dialog').getByRole('button', { name: 'Remove lock' }).click();
  await expect(admin.getByText('Lock removed')).toBeVisible();
  await openRecord(a, id);
  await expect(status(a)).toContainText('Locked by 1 lathi');
  await openRecord(b, id);
  await expect(b.getByText('Saakh is checking this record')).toBeVisible();
  await find(x.phone);
  await admin.locator('tr, .row.ev', { hasText: 'Test Lathi B' }).getByRole('button', { name: 'Restore lock' }).click();
  await admin.getByRole('dialog').getByLabel('Reason').fill('Break test');
  await admin.getByRole('dialog').getByRole('button', { name: 'Restore lock' }).click();
  await expect(admin.getByText('Lock restored')).toBeVisible();
  await openRecord(a, id);
  await expect(status(a)).toContainText('Locked by 2 lathis');

  const y = person('Yashwant');
  const yid = await lockNew(a, y);
  await admin.goto(`/admin/records?q=${y.phone}`);
  await expect(admin.getByRole('heading', { level: 2, name: y.name })).toBeVisible();
  await reasoned('Hold', 'Hold', 'Record on hold');
  await searchFor(b, y.phone);
  await expect(b.getByText(/No locks for/)).toBeVisible();
  await openRecord(a, yid);
  await expect(a.getByText('Saakh is checking this record')).toBeVisible();
  await admin.goto(`/admin/records?q=${y.phone}`);
  await reasoned('Erase record', 'Erase for good', 'Record erased');
  await a.goto(`/person/${yid}`);
  await expect(a.getByText("This record isn't on Saakh any more")).toBeVisible();
  await a.goto('/locked');
  await expect(a.locator('.row', { hasText: y.name })).toHaveCount(0);
  void info;
});

test('admin forms refuse bad values and save nothing', async ({ open }, info) => {
  const admin = await open('admin');
  const save = async (label: string) => {
    if (isPhone(info)) await admin.getByRole('button', { name: 'Save settings' }).click();
    else await admin.locator('form', { has: admin.getByLabel(label) }).getByRole('button', { name: 'Save' }).click();
  };
  await admin.goto('/admin/settings');
  const field = admin.getByLabel('Searches per lathi per hour');
  await expect(field).not.toHaveValue('');
  const before = await field.inputValue(); // the run raises the limits, so whatever the database holds now
  for (const bad of ['0', 'abc', '1.5', '-5']) {
    await field.fill(bad);
    await save('Searches per lathi per hour');
    await expect(admin.getByText('Enter a whole number above 0.')).toBeVisible();
  }
  await admin.reload();
  await expect(field).toHaveValue(before);

  await admin.goto('/admin/lathis');
  await admin.getByLabel('Search lathis').fill('Test Lathi B');
  if (isPhone(info)) await admin.locator('.row', { hasText: 'Test Lathi B' }).click();
  await admin.getByRole('button', { name: /^(Extend|Restore)$/ }).first().click();
  // No date in the past (or over 10 years ahead) can even be picked: no earlier year, earlier months and days greyed out
  const dialog = admin.getByRole('dialog');
  const monthName = (y: number, m: number) => new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' });
  const [ty, tm, td] = todayIST().split('-').map(Number);
  await dialog.getByRole('button', { name: /^Paid until/ }).click();
  await expect(dialog.getByRole('button', { name: String(ty - 1), exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: String(ty + 11), exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: String(ty), exact: true }).click();
  if (tm > 1) await expect(dialog.getByRole('button', { name: `${monthName(ty, tm - 1)} ${ty}`, exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: `${monthName(ty, tm)} ${ty}`, exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Previous month' })).toBeDisabled();
  if (td > 1) await expect(dialog.getByRole('button', { name: `${td - 1} ${monthName(ty, tm)} ${ty}`, exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await admin.goto('/admin/records');
  await admin.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(admin.getByText('Type a mobile, name, GST or bank account.')).toBeVisible();

  await admin.goto('/admin/users');
  await admin.getByLabel('Search users').fill('Test Owner A');
  await expect(admin.getByText('Test Owner A').first()).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Remove access' })).toHaveCount(0);
});
