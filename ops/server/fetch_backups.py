#!/usr/bin/env python3
"""Saakh: copy each night's locked backups from GitHub to this server, and keep them by the agreed rules.

Runs as the 'saakh' account from saakh-fetch.timer (8:00, 10:00 and 13:00, and after a missed start), because
GitHub's nightly run can start hours late. The files stay locked (age): this server never has the key.
Keeps every night's database copy 8 weeks, the first copy of each month 12 months, the photos 8 weeks and the
health numbers 8 weeks; always at least the newest few, so a stopped robot can never empty a folder.
Every download and every removal is written to logs/fetch.log; logs/last-fetch.json is read by the watchdog.
"""
import datetime as dt
import json
import os
import re
import shutil
import signal
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(os.environ.get('SAAKH_ROOT', '/srv/saakh'))
REPO = 'dhwanit-24/saakh'
API = 'https://api.github.com'
NAME = re.compile(r'^saakh-(db|photos|health)-(\d{4}-\d{2}-\d{2})$')
FILE = re.compile(r'^saakh-(?:db|photos|health)-(\d{4}-\d{2}-\d{2})\.(?:tar\.age|json)$')
# kind: (folder, file ending, keep days, always keep the newest)
KINDS = {
    'db': ('backups/daily', '.tar.age', 56, 7),
    'photos': ('backups/photos', '.tar.age', 56, 2),
    'health': ('health', '.json', 56, 7),
}
MONTHLY = ('backups/monthly', 366, 3)
AGE_HEADER = b'age-encryption.org/v1\n'


def log(msg):
    line = f'{dt.datetime.now().isoformat(timespec="seconds")} {msg}'
    print(line, flush=True)
    with open(ROOT / 'logs' / 'fetch.log', 'a', encoding='utf-8') as f:
        f.write(line + '\n')


def file_day(name):
    m = FILE.match(name)
    return dt.date.fromisoformat(m.group(1)) if m else None


def to_remove(days, today, keep_days, keep_newest):
    """The dates to remove: older than keep_days, except the newest keep_newest, which always stay."""
    newest = set(sorted(days, reverse=True)[:keep_newest])
    return {d for d in days if d < today - dt.timedelta(days=keep_days) and d not in newest}


def monthly_picks(daily_days, months_kept):
    """For each month without a monthly copy, its earliest nightly copy."""
    first = {}
    for d in sorted(daily_days):
        first.setdefault(d.strftime('%Y-%m'), d)
    return [d for month, d in sorted(first.items()) if month not in months_kept]


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


NO_REDIRECT = urllib.request.build_opener(_NoRedirect)


def _headers(token):
    return {'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'saakh-home-server'}


def artifacts(token):
    found, page = [], 1
    while True:
        req = urllib.request.Request(f'{API}/repos/{REPO}/actions/artifacts?per_page=100&page={page}',
                                     headers=_headers(token))
        with urllib.request.urlopen(req, timeout=60) as r:
            batch = json.load(r)['artifacts']
        found += batch
        if len(batch) < 100 or page >= 10:
            return found
        page += 1


def download_zip(artifact_id, token, dest):
    req = urllib.request.Request(f'{API}/repos/{REPO}/actions/artifacts/{artifact_id}/zip', headers=_headers(token))
    try:
        body = NO_REDIRECT.open(req, timeout=60)        # GitHub answers with a short-lived link instead
    except urllib.error.HTTPError as e:
        if e.code not in (301, 302, 303, 307, 308):
            raise
        e.close()
        # The link is signed and lasts a minute; it is opened without our token, which must not leave GitHub.
        body = urllib.request.urlopen(urllib.request.Request(e.headers['Location'],
                                                             headers={'User-Agent': 'saakh-home-server'}), timeout=600)
    with body, open(dest, 'wb') as out:
        shutil.copyfileobj(body, out)


def unpack(zip_path, ending, target):
    """Take the one file out of GitHub's zip; refuse anything that isn't what the robot makes."""
    part = target.with_name(target.name + '.part')
    try:
        with zipfile.ZipFile(zip_path) as z:
            names = [n for n in z.namelist() if not n.endswith('/')]
            if len(names) != 1 or not names[0].endswith(ending):
                raise RuntimeError(f'unexpected contents {names}')
            with z.open(names[0]) as src, open(part, 'wb') as out:
                shutil.copyfileobj(src, out)
        if ending == '.tar.age':
            with open(part, 'rb') as f:
                if f.read(len(AGE_HEADER)) != AGE_HEADER:
                    raise RuntimeError('not a locked (age) file, refused')
        else:
            json.loads(part.read_text(encoding='utf-8'))
        os.replace(part, target)
    finally:
        part.unlink(missing_ok=True)


def fetch(token, errors):
    got, done = [], set()
    for a in sorted(artifacts(token), key=lambda a: a['created_at'], reverse=True):   # newest of a day wins
        m = NAME.match(a['name'])
        if not m or a.get('expired') or a['name'] in done:
            continue
        done.add(a['name'])
        kind, day = m.groups()
        folder, ending, _, _ = KINDS[kind]
        target = ROOT / folder / f'{a["name"]}{ending}'
        if target.exists():
            continue
        try:
            with tempfile.TemporaryDirectory() as tmp:     # the service's private /tmp: systemd clears it even after a kill
                zip_path = Path(tmp) / 'artifact.zip'
                download_zip(a['id'], token, zip_path)
                unpack(zip_path, ending, target)
            got.append(a['name'])
            log(f'downloaded {target.name} ({target.stat().st_size:,} bytes)')
        except Exception as e:
            errors.append(f'{a["name"]}: {e}')
            log(f'FAILED {a["name"]}: {e}')
    return got


def keep_monthly():
    daily, monthly = ROOT / KINDS['db'][0], ROOT / MONTHLY[0]
    days = {d: p for p in daily.iterdir() if (d := file_day(p.name))}
    kept = {d.strftime('%Y-%m') for p in monthly.iterdir() if (d := file_day(p.name))}
    for d in monthly_picks(days, kept):
        os.link(days[d], monthly / days[d].name)    # a second name for the same file: no extra space
        log(f'kept {days[d].name} as the copy for {d:%B %Y}')


def tidy(folder, keep_days, keep_newest, today):
    files = {d: p for p in (ROOT / folder).iterdir() if (d := file_day(p.name))}
    for d in sorted(to_remove(files, today, keep_days, keep_newest)):
        files[d].unlink()
        log(f'removed {folder}/{files[d].name} (older than {keep_days} days)')


def newest(folder):
    days = [d for p in (ROOT / folder).iterdir() if (d := file_day(p.name))]
    return max(days).isoformat() if days else None


def clear_leftovers():
    """Half-written files from a run that was killed (only one run happens at a time)."""
    for folder, *_ in KINDS.values():
        for p in (ROOT / folder).glob('*.part'):
            p.unlink()
            log(f'removed leftover {folder}/{p.name}')


def run(errors):
    clear_leftovers()
    token_file = ROOT / 'secrets' / 'github-token'
    token = token_file.read_text().strip() if token_file.exists() else ''
    if not token:
        errors.append('no GitHub token yet: put it in secrets/github-token (see README.md)')
        log(errors[-1])
        return []
    if len(token.split()) != 1:     # a second line would break the web header, and Python's error would show it
        errors.append('secrets/github-token must hold only the token, on one line')
        log(errors[-1])
        return []
    try:
        got = fetch(token, errors)
    except Exception as e:      # GitHub or the network is down: nothing is removed this time
        errors.append(f'GitHub list failed: {e}')
        log(errors[-1])
        return []
    # Tidy once GitHub has answered. A copy that failed to download doesn't stop it: the newest copies always stay.
    today = dt.date.today()
    keep_monthly()
    for folder, _, keep_days, keep_newest in KINDS.values():
        tidy(folder, keep_days, keep_newest, today)
    tidy(MONTHLY[0], MONTHLY[1], MONTHLY[2], today)
    return got


def main():
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))    # a stop or reboot still cleans up after itself
    errors, got = [], []
    try:
        got = run(errors)
    except Exception as e:
        errors.append(f'unexpected: {e!r}')
        try:
            log(errors[-1])
        except OSError:
            print(errors[-1], flush=True)
    try:    # written whole or not at all; the watchdog also notices when ran_at gets old
        status = {'ran_at': dt.datetime.now().isoformat(timespec='seconds'), 'downloaded': got, 'errors': errors,
                  'newest': {kind: newest(folder) for kind, (folder, *_) in KINDS.items()}}
        tmp = ROOT / 'logs' / 'last-fetch.json.tmp'
        tmp.write_text(json.dumps(status, indent=1), encoding='utf-8')
        os.replace(tmp, ROOT / 'logs' / 'last-fetch.json')
    except Exception as e:
        errors.append(f'status not written: {e!r}')
        print(errors[-1], flush=True)
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
