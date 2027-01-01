#!/usr/bin/env python3
"""Saakh watchdog: watches the live app from the owner's home server and reports on Discord.

  check      every 5 minutes: the live site opens and the live database answers (which also keeps the free
             Supabase project from pausing), and this server has room. Two failures in a row post one alert in
             #saakh-alerts; "working again" follows after 15 minutes without a failure, so a flapping service is
             one alert. It also finishes any morning or afternoon work that Discord or the internet blocked.
  morning    10:05, after the 10:00 backup download (GitHub's 3:47 run often starts hours late): the day's summary and tasks in #saakh-daily (tick ✅ when done),
             and an alert if last night's numbers need a look.
  afternoon  14:00: a second reminder if the morning message has no ✅ from the owner; alerts if last night's
             backup (or Sunday's photo copy) still isn't here.
Runs as the 'saakh' account from systemd timers; nothing runs in between. Remembers in logs/watchdog.json and
writes what it did to logs/watchdog.log. If this server is off, nothing can warn: no morning message means look
at the server.
"""
import datetime as dt
import json
import os
import re
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path

import discord_bot

try:
    import fcntl
except ImportError:     # Windows, where only the tests run
    fcntl = None

ROOT = Path(os.environ.get('SAAKH_ROOT', '/srv/saakh'))
MB, GB = 1024 ** 2, 1024 ** 3
DATABASE_LIMIT, PHOTOS_LIMIT, DISK_LIMIT = 350 * MB, 150 * MB, 10 * GB     # from docs/maintenance.md
MORNING, AFTERNOON = dt.time(10, 5), dt.time(14)
PASSES_TO_CLEAR = 3     # 15 minutes without a failure before "working again"
ONLINE_CHECK = 'https://www.gstatic.com/generate_204'       # is it Saakh, or this server's own internet?
USER_AGENT = 'saakh-home-server watchdog'
OPENER = discord_bot.OPENER     # never follows a redirect: a moved page counts as a failure

post, ticked_by = discord_bot.post, discord_bot.ticked_by

DAILY = ['Open the live site, sign in and do one search',
         'Admin: Pending (new lathis) and Problems',
         'Glance at email from Supabase, GitHub, Cloudflare and Google']
WEEKLY = ['Admin: lathis near their paid-until date, and complaints waiting (reply within 15 days)']
MONTHLY = ['Supabase Usage page: data transfer, monthly active users, storage',
           'Supabase Advisors: nothing new and unexplained',
           'Copy the newest locked backups to the pendrive; on your PC, open one with your age key',
           'Supabase changelog: deprecations (a Postgres upgrade means: update backup.yml first)',
           'GitHub Security tab: Dependabot alerts',
           'Copy the PC-only items (CLAUDE.md, docs, design, .claude, old tries, the before-github branch, '
           'C:\\saakh\\backups) to the pendrive']
QUARTERLY = ['Restore practice in a temporary project (about an hour)',
             'Sign in to the test site with Google once (Google deletes unused sign-in clients)',
             'Update the packages on the test site, run the tests, then push']
YEARLY = ['Recovery codes and the age key are still where the access checklist says',
          'Who can get in: Supabase, Cloudflare and GitHub members, Saakh admins',
          'Read the free-plan pages again (Supabase, Cloudflare, GitHub)',
          'Lawyer review of the privacy page and terms']


class SetupError(Exception):
    pass


def now():
    return dt.datetime.now().astimezone()


def log(msg):
    line = f'{now().isoformat(timespec="seconds")} {msg}'
    print(line, flush=True)
    with open(ROOT / 'logs' / 'watchdog.log', 'a', encoding='utf-8') as f:
        f.write(line + '\n')


def settings():
    s = json.loads((ROOT / 'settings.json').read_text(encoding='utf-8'))
    return {**s['discord'], **s['live']}


def read_secret(name):
    path = ROOT / 'secrets' / name
    value = path.read_text().strip() if path.exists() else ''
    if len(value.split()) != 1:     # empty, or a second line that Python's header error would print
        raise SetupError(f'secrets/{name} must hold the key, on one line (see README.md)')
    return value


def fetch(url, method='GET', headers=None, data=None):
    req = urllib.request.Request(url, data=data, method=method, headers={'User-Agent': USER_AGENT, **(headers or {})})
    with OPENER.open(req, timeout=20) as r:
        return r.status, r.read(500_000), r.headers


def reason(e):
    if isinstance(e, urllib.error.HTTPError):
        return f'it answered {e.code}'
    if isinstance(e, urllib.error.URLError):
        return f'no answer ({e.reason})'
    if isinstance(e, TimeoutError):
        return 'no answer in 20 seconds'
    return str(e)[:200] or type(e).__name__


def check_site(s):
    status, body, _ = fetch(s['site'])
    page = body.decode('utf-8', 'replace')
    if status != 200 or '<div id="root">' not in page:
        return "the page came back without Saakh's app in it"
    app = re.search(r'src="(/assets/[^"]+\.js)"', page)
    if not app:
        return "the page doesn't name its app file"
    try:
        status, _, headers = fetch(s['site'].rstrip('/') + app.group(1), 'HEAD')
    except urllib.error.HTTPError as e:
        e.close()
        return f'its app file answered {e.code}'
    # Cloudflare answers a missing file with the main page and 200, so the type is what tells them apart.
    if 'javascript' not in headers.get('Content-Type', ''):
        return 'its app file is missing (the site sent a page instead)'
    return None


def check_database(s):
    key = read_secret('live-publishable-key')
    _, body, _ = fetch(s['supabase'].rstrip('/') + '/rest/v1/rpc/get_public_settings', 'POST',
                       {'apikey': key, 'Content-Type': 'application/json'}, b'{}')
    json.loads(body)
    return None


def online():
    try:
        return fetch(ONLINE_CHECK)[0] == 204
    except Exception:
        return False


def disk_free():
    return shutil.disk_usage(ROOT).free


def restart_needed():
    """Ubuntu leaves this file when an installed update (a kernel, libc) waits for a restart; nothing restarts by itself."""
    return Path('/run/reboot-required').exists()


CHECKS = {'site': ('The live site', check_site), 'database': ('The live database', check_database)}


def when(iso, t):
    d = dt.datetime.fromisoformat(iso).astimezone(t.tzinfo)
    return f'{d:%H:%M}' if d.date() == t.date() else f'{d:%d %b %H:%M}'


def minutes(iso_from, iso_to):
    return int((dt.datetime.fromisoformat(iso_to) - dt.datetime.fromisoformat(iso_from)).total_seconds() // 60)


def alert(s, text):
    """Post to #saakh-alerts. False if Discord couldn't be reached, so the caller tries again next time."""
    try:
        post(s['alerts_channel'], text)
    except (discord_bot.DiscordError, ValueError, OSError) as e:
        log(f'alert NOT sent ({e}): {text}')
        return False
    log(f'alert: {text}')
    return True


def follow(state, s, t, name, problem):
    """One check's result. An episode opens at 2 failures in a row and closes after 15 minutes without one."""
    label, stamp = CHECKS[name][0], t.isoformat(timespec='minutes')
    c = state.setdefault('checks', {}).setdefault(name, {})
    if c.get('green') and alert(s, c['green']):     # a "working again" that Discord missed last time
        del c['green']
    if problem:
        c['streak'] = c.get('streak', 0) + 1
        c['passes'] = 0
        c.pop('ok_since', None)
        c.setdefault('since', stamp)
        c['reason'] = problem
        if c['streak'] >= 2:
            c['open'] = True
            if not c.get('alerted'):
                c['alerted'] = alert(s, f'🔴 {label} has failed every check since {when(c["since"], t)}: {problem}.')
        return
    c['streak'] = 0
    pending = c.get('green')
    if c.get('open'):
        c['passes'] = c.get('passes', 0) + 1
        c.setdefault('ok_since', stamp)
        if c['passes'] < PASSES_TO_CLEAR:
            return
        state.setdefault('outages', []).append({'what': label, 'from': c['since'], 'to': c['ok_since']})
        if c.get('alerted'):
            green = (f'🟢 {label} is working again since {when(c["ok_since"], t)} '
                     f'(it failed for {minutes(c["since"], c["ok_since"])} minutes).')
            if not alert(s, green):
                pending = green
    state['checks'][name] = {'green': pending} if pending else {}


def run_check(state, s, t):
    results = {}
    for name, (_, test) in CHECKS.items():
        try:
            results[name] = test(s)
        except Exception as e:
            results[name] = reason(e)
    if any(results.values()) and not online():
        if not state.get('offline'):
            state['offline'] = t.isoformat(timespec='minutes')
            log("this server has no internet: Saakh's checks are paused")
        return
    since = state.pop('offline', None)
    if since:
        log('internet back')
        if minutes(since, t.isoformat(timespec='minutes')) >= 10:
            state.setdefault('outages', []).append({'offline': True, 'from': since,
                                                    'to': t.isoformat(timespec='minutes')})
    for name, problem in results.items():
        follow(state, s, t, name, problem)
    state['outages'] = [o for o in state.get('outages', [])
                        if dt.datetime.fromisoformat(o['to']) > t - dt.timedelta(days=7)]
    free = disk_free()
    if free < DISK_LIMIT and not state.get('disk_alerted'):
        state['disk_alerted'] = alert(s, f'🔴 This server has only {free / GB:.1f} GB free (alert below 10 GB). '
                                         'Backups need room.')
    elif free >= DISK_LIMIT and state.get('disk_alerted'):
        state['disk_alerted'] = not alert(s, f'🟢 This server has room again: {free / GB:.1f} GB free.')
    catch_up(state, s, t)


def catch_up(state, s, t):
    """Finish what a morning or afternoon run couldn't (Discord or the internet was down): every 5 minutes."""
    today = t.date().isoformat()
    if state.get('morning_due') == today and state.get('morning', {}).get('date') != today:
        run_morning(state, s, t)
    if state.get('afternoon_due') == today:
        remind(state, s, t)
        health_alerts(state, s, t)
        backup_alerts(state, s, t)


# ----- what the morning message shows -----

def day_file(folder, prefix, ending, day):
    """Today's file, or else the newest one, with its date; (None, None) when there is none."""
    files = sorted((ROOT / folder).glob(f'{prefix}-????-??-??{ending}'))
    exact = ROOT / folder / f'{prefix}-{day.isoformat()}{ending}'
    path = exact if exact.exists() else (files[-1] if files else None)
    return (path, dt.date.fromisoformat(path.name[len(prefix) + 1:len(prefix) + 11])) if path else (None, None)


def last_fetch():
    try:
        return json.loads((ROOT / 'logs' / 'last-fetch.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}


def status_line(state, t):
    parts = []
    for o in state.get('outages', []):
        if dt.datetime.fromisoformat(o['to']) > t - dt.timedelta(hours=24):
            span = f'{when(o["from"], t)} to {when(o["to"], t)}'
            parts.append(f'no internet here {span}, so nothing was checked' if o.get('offline')
                         else f'{o["what"]} failed {span}')
    if len(parts) > 5:
        parts = parts[:5] + [f'and {len(parts) - 5} more']
    for name, c in state.get('checks', {}).items():
        if name in CHECKS and c.get('open'):
            how = 'still failing' if c.get('streak') else 'failing on and off'
            parts.append(f'{CHECKS[name][0]} {how} since {when(c["since"], t)}')
    return 'Site and database: ' + ('; '.join(parts) + '.' if parts else 'no problems in the last 24 hours.')


def backup_line(t):
    path, date = day_file('backups/daily', 'saakh-db', '.tar.age', t.date())
    if date == t.date():
        line = f"Backup: last night's copy is here ({path.stat().st_size / 1024:,.1f} KB, locked)."
    else:
        again = ' (GitHub is often late; the server tries again at 13:00)' if t.hour < 13 else ''
        line = f"Backup: last night's copy isn't here yet{again}. Newest: {f'{date:%d %b}' if date else 'none'}."
    errors = last_fetch().get('errors')
    return line + (f' Last download problem: {errors[0][:150]}' if errors else '')


def numbers_line(day):
    path, date = day_file('health', 'saakh-health', '.json', day)
    if not path:
        return 'Numbers: none yet.'
    try:
        h = json.loads(path.read_text(encoding='utf-8'))
        return (f'Numbers{"" if date == day else f" (from {date:%d %b})"}: database {h["database_bytes"] / MB:.0f} MB '
                f'of 500 · photos {h["photo_bytes"] / MB:.0f} MB · lathis {h["lathis"]} · people {h["people"]} · '
                f'active locks {h["active_locks"]} · nightly clean-up {h["cleanup_ok_7d"]} of '
                f'{h["cleanup_runs_7d"]} OK.')
    except (OSError, ValueError, KeyError, TypeError) as e:
        return f'Numbers: unreadable ({reason(e)}).'


def tasks_for(day):
    tasks = list(DAILY)
    if day.weekday() == 6:
        tasks += WEEKLY
        if day.day <= 7:
            tasks += MONTHLY
            if day.month in (1, 4, 7, 10):
                tasks += QUARTERLY
            if day.month == 1:
                tasks += YEARLY
    return tasks


def summary(state, t):
    return '\n'.join([
        f'**Saakh, {t:%a %d %b}**' + (' (sent late)' if t.time() >= dt.time(11) else ''),
        status_line(state, t),
        backup_line(t),
        numbers_line(t.date()),
        f'Server: {disk_free() / GB:.0f} GB free.'
        + (' A restart is waiting for security updates: run sudo reboot at a quiet time.' if restart_needed() else ''),
        '',
        '**Today**',
        *[f'• {task}' for task in tasks_for(t.date())],
        '',
        'Tick ✅ on this message when done.',
    ])


def health_alerts(state, s, t):
    """Once per night's numbers: alert if anything in them needs a look."""
    path, date = day_file('health', 'saakh-health', '.json', t.date())
    if date != t.date() or state.get('health_done') == date.isoformat():
        return
    failed = state.get('cleanup_failed', 0)
    try:
        h = json.loads(path.read_text(encoding='utf-8'))
        problems = []
        if not h['cleanup_active']:
            problems.append('the nightly clean-up job is switched off')
        failed = h['cleanup_runs_7d'] - h['cleanup_ok_7d']
        if failed > state.get('cleanup_failed', 0):     # the count covers 7 days: tell each failure once
            problems.append(f'the nightly clean-up failed {failed} of its last {h["cleanup_runs_7d"]} runs')
        last = h['cleanup_last_run']
        if not last or t - dt.datetime.fromisoformat(last) > dt.timedelta(hours=26):
            problems.append('the nightly clean-up has not run for over a day')
        if h['database_bytes'] > DATABASE_LIMIT:
            problems.append(f'the database is {h["database_bytes"] / MB:.0f} MB (act at 350 of 500)')
        if h['photo_bytes'] > PHOTOS_LIMIT:
            problems.append(f'photos are {h["photo_bytes"] / MB:.0f} MB (act at 150: move the photo copies off '
                            'GitHub, see docs/maintenance.md)')
    except (OSError, ValueError, KeyError, TypeError) as e:
        problems = [f"last night's numbers are unreadable ({reason(e)})"]
    if not problems or alert(s, "🟠 Last night's numbers need a look: " + '; '.join(problems) + '.'):
        state['health_done'] = date.isoformat()
        state['cleanup_failed'] = failed


def run_morning(state, s, t):
    if t.time() < MORNING:
        return      # a catch-up for yesterday after a power cut: today's own 10:05 run is still to come
    today = t.date().isoformat()
    state['morning_due'] = today
    if state.get('morning', {}).get('date') != today:
        try:
            message = post(s['daily_channel'], summary(state, t))
        except (discord_bot.DiscordError, ValueError, OSError) as e:
            log(f'morning message NOT sent ({e}); tried again every 5 minutes')
        else:
            state['morning'] = {'date': today, 'id': message, 'at': t.isoformat(timespec='minutes')}
            log('morning message posted')
    health_alerts(state, s, t)


def remind(state, s, t):
    """The second reminder, once, if the owner hasn't ticked a morning message that has been up 3 hours."""
    m = state.get('morning', {})
    if (m.get('date') != t.date().isoformat() or m.get('reminded')
            or t - dt.datetime.fromisoformat(m['at']) < dt.timedelta(hours=3)):
        return
    try:
        ticked = ticked_by(s['daily_channel'], m['id'], s['owner_user'])
        if not ticked:
            post(s['daily_channel'], "Second reminder: no ✅ yet on this morning's message. Today:\n"
                 + '\n'.join(f'• {task}' for task in tasks_for(t.date())), reply_to=m['id'])
    except (discord_bot.DiscordError, ValueError, OSError) as e:
        log(f'second reminder NOT done ({e}); tried again every 5 minutes')
    else:
        m['reminded'] = True
        log('owner ticked the morning message' if ticked else 'second reminder posted')


def backup_alerts(state, s, t):
    """After the last download of the day: once a day, alert if the backup chain broke."""
    day = t.date()
    if state.get('backup_alerts_done') == day.isoformat():
        return
    missing = []
    if day_file('backups/daily', 'saakh-db', '.tar.age', day)[1] != day:
        missing.append("last night's backup isn't on the server (GitHub → Actions → Backup: did it run?)")
    elif day_file('health', 'saakh-health', '.json', day)[1] != day:
        missing.append("last night's health numbers are missing (the backup itself arrived)")
    if day.weekday() == 6 and day_file('backups/photos', 'saakh-photos', '.tar.age', day)[1] != day:
        missing.append("this Sunday's photo copy isn't on the server")
    problems = list(missing)
    status = last_fetch()
    ran = status.get('ran_at')
    ran_at = dt.datetime.fromisoformat(ran).astimezone() if ran else None
    if not ran_at or t - ran_at > dt.timedelta(hours=26):
        since = when(ran_at.isoformat(), t) if ran_at else 'ever'
        problems.append(f'backup downloads have not run since {since} (systemctl status saakh-fetch.timer)')
    elif missing and status.get('errors'):     # errors alone, with nothing missing, are in the morning message
        problems.append(f'the last download said: {"; ".join(status["errors"])[:300]}')
    if not problems or alert(s, '🔴 Backups: ' + '; '.join(problems) + '.'):
        state['backup_alerts_done'] = day.isoformat()


def run_afternoon(state, s, t):
    if t.time() < AFTERNOON:
        return      # a catch-up for yesterday after a power cut: today's own 14:00 run is still to come
    state['afternoon_due'] = t.date().isoformat()
    if state.get('morning', {}).get('date') != t.date().isoformat():
        run_morning(state, s, t)
    remind(state, s, t)
    health_alerts(state, s, t)
    backup_alerts(state, s, t)


MODES = {'check': run_check, 'morning': run_morning, 'afternoon': run_afternoon}


def load_state():
    try:
        return json.loads((ROOT / 'logs' / 'watchdog.json').read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {}
    except ValueError:
        log('logs/watchdog.json was unreadable: starting afresh')
        return {}


def save_state(state):
    tmp = ROOT / 'logs' / 'watchdog.json.tmp'
    tmp.write_text(json.dumps(state, indent=1), encoding='utf-8')
    os.replace(tmp, ROOT / 'logs' / 'watchdog.json')


def main(args):
    if len(args) != 1 or args[0] not in MODES:
        print(__doc__)
        return 2
    sys.stdout.reconfigure(errors='backslashreplace')      # printing a message never fails on its emoji
    with open(ROOT / 'logs' / 'watchdog.lock', 'w') as lock:
        if fcntl:
            fcntl.flock(lock, fcntl.LOCK_EX)    # one run at a time: 10:05 and a 5-minute check can meet
        state = load_state()
        try:
            MODES[args[0]](state, settings(), now())
            return 0
        except Exception as e:
            log(f'FAILED {args[0]}: {reason(e)}')
            return 1
        finally:
            save_state(state)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
