"""Checks for watchdog.py: python3 -m unittest test_watchdog (from this folder). Fake clock, Discord and site."""
import datetime as dt
import http.server
import json
import os
import tempfile
import threading
import unittest
from pathlib import Path

os.environ.setdefault('SAAKH_ROOT', tempfile.mkdtemp())
import watchdog as wd  # noqa: E402

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
MB, GB = wd.MB, wd.GB
WED, THU = dt.date(2026, 12, 30), dt.date(2026, 12, 31)
TUE = WED - dt.timedelta(days=1)
SUNDAY = dt.date(2027, 1, 10)       # a 2nd Sunday: weekly tasks only


def at(day, hour, minute=0):
    return dt.datetime(day.year, day.month, day.day, hour, minute, tzinfo=IST)


class Watchdog(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        for d in ('backups/daily', 'backups/photos', 'health', 'logs', 'secrets'):
            (self.root / d).mkdir(parents=True)
        (self.root / 'settings.json').write_text(json.dumps({
            'discord': {'alerts_channel': '1', 'daily_channel': '2', 'owner_user': '111'},
            'live': {'site': 'https://site.invalid', 'supabase': 'https://db.invalid'}}))
        names = ('ROOT', 'post', 'ticked_by', 'CHECKS', 'online', 'disk_free', 'restart_needed', 'now')
        old = {n: getattr(wd, n) for n in names}
        self.addCleanup(lambda: [setattr(wd, n, v) for n, v in old.items()])
        self.sent, self.discord_down, self.ticked = [], False, False
        self.site = self.db = None      # None: working; text: what's wrong
        self.internet, self.free = True, 50 * GB
        wd.ROOT = self.root
        wd.post = self.post
        wd.ticked_by = lambda channel, message, user: self.ticked and user == '111'     # only the owner's tick
        wd.CHECKS = {'site': ('The live site', lambda s: self.site), 'database': ('The live database', lambda s: self.db)}
        wd.online, wd.disk_free = (lambda: self.internet), (lambda: self.free)
        self.restart = False
        wd.restart_needed = lambda: self.restart

    def post(self, channel, text, reply_to=None):
        if self.discord_down:
            raise wd.discord_bot.DiscordError('Discord is down')
        self.sent.append((channel, text, reply_to))
        return str(1000 + len(self.sent))

    def run_at(self, mode, t):
        wd.now = lambda: t
        return wd.main([mode])

    def checks(self, day, hour, minutes):
        for m in minutes:
            self.run_at('check', at(day, hour, m))

    def alerts(self):
        return [text for channel, text, _ in self.sent if channel == '1']

    def daily(self):
        return [(text, reply) for channel, text, reply in self.sent if channel == '2']

    def state(self):
        return json.loads((self.root / 'logs/watchdog.json').read_text(encoding='utf-8'))

    def backup(self, day, kind='db', folder='daily'):
        (self.root / f'backups/{folder}/saakh-{kind}-{day}.tar.age').write_bytes(b'age-encryption.org/v1\n' + b'x' * 12000)

    def health(self, day, **change):
        h = {'lathis': 1, 'people': 2, 'accounts': 2, 'photo_bytes': 0, 'photo_files': 0, 'active_locks': 0,
             'cleanup_active': True, 'cleanup_runs_7d': 7, 'cleanup_ok_7d': 7, 'database_bytes': 28 * MB,
             'cleanup_last_run': at(day, 3).isoformat(), 'tables_saved': 11, 'accounts_saved': 2, **change}
        (self.root / f'health/saakh-health-{day}.json').write_text(json.dumps(h))

    def downloads(self, ran_at, errors=()):
        (self.root / 'logs/last-fetch.json').write_text(json.dumps({'ran_at': ran_at.replace(tzinfo=None).isoformat(),
                                                                    'errors': list(errors)}))

    def good_night(self, day):
        self.backup(day)
        self.health(day)
        self.downloads(at(day, 13))

    # ----- every 5 minutes -----

    def test_an_outage_alerts_once_then_says_when_it_is_back(self):
        self.site = 'it answered 503'
        self.checks(WED, 3, [0])
        self.assertEqual(self.alerts(), [])                     # one failure can be a blip
        self.checks(WED, 3, [5, 10])
        self.assertEqual(len(self.alerts()), 1)
        for part in ('The live site', 'since 03:00', '503'):
            self.assertIn(part, self.alerts()[0])
        self.site = None
        self.checks(WED, 3, [15, 20])
        self.assertEqual(len(self.alerts()), 1)                 # 15 minutes clean before "working again"
        self.checks(WED, 3, [25])
        self.assertEqual(len(self.alerts()), 2)
        self.assertIn('working again since 03:15 (it failed for 15 minutes)', self.alerts()[1])
        self.assertEqual(len(self.state()['outages']), 1)

    def test_a_single_blip_says_nothing(self):
        self.db = 'no answer in 20 seconds'
        self.checks(WED, 3, [0])
        self.db = None
        self.checks(WED, 3, [5, 10, 15, 20])
        self.assertEqual(self.sent, [])
        self.assertEqual(self.state()['outages'], [])

    def test_a_flapping_service_is_one_alert(self):
        for hour in (1, 2):         # down, down, up: over and over for two hours
            for minute in range(0, 60, 15):
                self.db = 'it answered 502'
                self.checks(WED, hour, [minute, minute + 5])
                self.db = None
                self.checks(WED, hour, [minute + 10])
        self.assertEqual(len(self.alerts()), 1)
        self.checks(WED, 3, [0, 5])
        self.assertEqual(len(self.alerts()), 2)
        self.assertIn('working again since 02:55', self.alerts()[1])

    def test_an_alert_is_tried_again_when_discord_is_down(self):
        self.site = 'it answered 500'
        self.checks(WED, 3, [0])
        self.discord_down = True
        self.checks(WED, 3, [5])
        self.discord_down = False
        self.checks(WED, 3, [10])
        self.assertEqual(len(self.alerts()), 1)

    def test_a_missed_working_again_is_sent_later(self):
        self.site = 'it answered 500'
        self.checks(WED, 3, [0, 5])
        self.site = None
        self.checks(WED, 3, [10, 15])
        self.discord_down = True
        self.checks(WED, 3, [20])
        self.discord_down = False
        self.checks(WED, 3, [25])
        self.assertEqual(len(self.alerts()), 2)
        self.assertIn('working again', self.alerts()[1])

    def test_no_internet_here_is_not_blamed_on_saakh_but_shows_in_the_summary(self):
        self.site = self.db = 'no answer (Name or service not known)'
        self.internet = False
        self.checks(WED, 2, [0, 5, 10, 15, 20])
        self.assertEqual(self.sent, [])
        self.site = self.db = None
        self.internet = True
        self.checks(WED, 2, [25])
        self.assertEqual(self.sent, [])
        self.good_night(WED)
        self.run_at('morning', at(WED, 10, 5))
        self.assertIn('no internet here 02:00 to 02:25, so nothing was checked', self.daily()[0][0])

    def test_a_full_disk_alerts_once_and_says_when_fixed(self):
        self.free = 5 * GB
        self.checks(WED, 3, [0, 5])
        self.free = 40 * GB
        self.checks(WED, 3, [10])
        self.assertEqual(len(self.alerts()), 2)
        self.assertIn('5.0 GB free', self.alerts()[0])
        self.assertIn('room again', self.alerts()[1])

    # ----- 10:05 -----

    def test_the_morning_summary_tells_the_night_and_goes_out_once(self):
        self.site = 'it answered 502'
        self.checks(TUE, 23, [0, 5])
        self.site = None
        self.checks(TUE, 23, [20, 25, 30])
        self.good_night(WED)
        self.run_at('morning', at(WED, 10, 5))
        self.run_at('morning', at(WED, 10, 30))
        self.assertEqual(len(self.daily()), 1)
        text = self.daily()[0][0]
        for part in ('Wed 30 Dec', 'The live site failed 29 Dec 23:00 to 29 Dec 23:20', "last night's copy is here",
                     'database 28 MB of 500', 'Open the live site'):
            self.assertIn(part, text)
        self.assertNotIn('Dependabot', text)                     # monthly tasks only on the 1st Sunday
        self.assertNotIn('late', text)
        self.assertTrue(text.endswith('Tick ✅ on this message when done.'))
        self.assertEqual(len(self.alerts()), 2)                  # only the night's outage and its end

    def test_the_summary_waits_for_the_10_oclock_download(self):
        self.good_night(WED)
        self.run_at('morning', at(WED, 9))          # e.g. a catch-up after a power cut
        self.assertEqual(self.daily(), [])
        self.run_at('morning', at(WED, 10, 5))
        self.assertEqual(len(self.daily()), 1)

    def test_the_summary_says_when_a_restart_is_waiting(self):
        self.good_night(WED)
        self.run_at('morning', at(WED, 10, 5))
        self.assertNotIn('restart', self.daily()[0][0])
        self.restart = True
        self.good_night(THU)
        self.run_at('morning', at(THU, 10, 5))
        self.assertIn('A restart is waiting for security updates', self.daily()[1][0])

    def test_the_summary_says_what_is_failing_right_now(self):
        self.site = 'it answered 503'
        self.checks(WED, 2, [0, 5])
        self.good_night(WED)
        self.run_at('morning', at(WED, 10, 5))
        self.assertIn('The live site still failing since 02:00', self.daily()[0][0])

    def test_old_outages_leave_the_summary(self):
        self.site = 'it answered 503'
        self.checks(WED - dt.timedelta(days=2), 3, [0, 5])
        self.site = None
        self.checks(WED - dt.timedelta(days=2), 3, [10, 15, 20])
        self.good_night(WED)
        self.run_at('morning', at(WED, 10, 5))
        self.assertIn('no problems in the last 24 hours', self.daily()[0][0])

    def test_the_longest_day_still_fits_in_one_message(self):
        sunday = dt.date(2027, 1, 3)        # 1st Sunday of January: every list of tasks
        self.downloads(at(sunday, 10), ['saakh-db-2027-01-03: ' + 'network dropped ' * 40])
        self.site = 'it answered 503'
        for hour in range(0, 8):             # a bad night: many short outages
            self.site = 'it answered 503'
            self.checks(sunday, hour, [0, 5])
            self.site = None
            self.checks(sunday, hour, [10, 15, 20])
        self.run_at('morning', at(sunday, 10, 5))
        text = self.daily()[0][0]
        self.assertLessEqual(len(text), 2000)
        for tasks in (wd.DAILY, wd.WEEKLY, wd.MONTHLY, wd.QUARTERLY, wd.YEARLY):
            self.assertIn(tasks[-1], text)
        self.assertIn('and 3 more', text)
        self.assertIn("isn't here yet", text)

    def test_which_tasks_come_when(self):
        self.assertEqual(wd.tasks_for(dt.date(2027, 1, 6)), wd.DAILY)                      # a Wednesday
        self.assertEqual(wd.tasks_for(SUNDAY), wd.DAILY + wd.WEEKLY)                       # 2nd Sunday
        self.assertEqual(wd.tasks_for(dt.date(2027, 2, 7)), wd.DAILY + wd.WEEKLY + wd.MONTHLY)
        self.assertEqual(wd.tasks_for(dt.date(2027, 4, 4)), wd.DAILY + wd.WEEKLY + wd.MONTHLY + wd.QUARTERLY)

    def test_bad_numbers_alert_once(self):
        self.backup(WED)
        self.downloads(at(WED, 13))
        self.health(WED, cleanup_active=False, cleanup_ok_7d=5, database_bytes=400 * MB, photo_bytes=200 * MB,
                    cleanup_last_run=at(WED - dt.timedelta(days=2), 3).isoformat())
        self.run_at('morning', at(WED, 10, 5))
        self.run_at('afternoon', at(WED, 14))
        self.assertEqual(len(self.alerts()), 1)
        for part in ('switched off', 'failed 2 of its last 7', 'has not run for over a day', '400 MB', '200 MB'):
            self.assertIn(part, self.alerts()[0])

    def test_one_failed_clean_up_is_told_once_not_for_a_week(self):
        for n in range(4):
            day = WED + dt.timedelta(days=n)
            self.backup(day)
            self.downloads(at(day, 13))
            self.health(day, cleanup_ok_7d=6)
            self.run_at('morning', at(day, 10, 5))
        self.assertEqual(len(self.alerts()), 1)

    def test_a_healthy_night_sends_no_alert(self):
        self.good_night(WED)
        self.run_at('morning', at(WED, 10, 5))
        self.ticked = True
        self.run_at('afternoon', at(WED, 14))
        self.assertEqual(self.alerts(), [])
        self.assertEqual(len(self.daily()), 1)

    def test_a_failed_morning_message_is_retried_every_5_minutes(self):
        self.good_night(WED)
        self.discord_down = True
        self.run_at('morning', at(WED, 10, 5))
        self.checks(WED, 10, [10])
        self.discord_down = False
        self.checks(WED, 10, [15, 20])
        self.assertEqual(len(self.daily()), 1)

    # ----- 14:00 -----

    def test_the_second_reminder_only_without_the_owners_tick(self):
        self.good_night(WED)
        self.run_at('morning', at(WED, 10, 5))
        self.run_at('afternoon', at(WED, 14))
        self.run_at('afternoon', at(WED, 14, 30))       # e.g. after a restart: never twice a day
        self.checks(WED, 14, [35, 40])
        reminders = self.daily()[1:]
        self.assertEqual(len(reminders), 1)
        self.assertIn('Second reminder', reminders[0][0])
        self.assertEqual(reminders[0][1], self.state()['morning']['id'])     # a reply to the 10:05 message
        self.good_night(THU)
        self.run_at('morning', at(THU, 10, 5))
        self.ticked = True
        self.run_at('afternoon', at(THU, 14))
        self.assertEqual(len(self.daily()), 3)          # two mornings and one reminder

    def test_no_reminder_for_a_morning_message_sent_late(self):
        self.good_night(WED)
        self.run_at('morning', at(WED, 12))
        self.run_at('afternoon', at(WED, 14))
        self.assertEqual(len(self.daily()), 1)
        self.assertIn('(sent late)', self.daily()[0][0])

    def test_a_missed_morning_message_goes_out_at_two(self):
        self.good_night(WED)
        self.discord_down = True
        self.run_at('morning', at(WED, 10, 5))
        self.discord_down = False
        self.run_at('afternoon', at(WED, 14))
        self.assertEqual(len(self.daily()), 1)
        self.assertIn('(sent late)', self.daily()[0][0])

    def test_catch_up_runs_after_a_power_cut_wait_for_their_hour(self):
        # Off from Wed 13:55 to Thu 06:00: at boot systemd fires the missed 14:00 (and 10:05) runs.
        self.good_night(WED)
        self.run_at('morning', at(WED, 10, 5))
        self.run_at('afternoon', at(THU, 6))
        self.run_at('morning', at(THU, 6))
        self.assertEqual(len(self.daily()), 1)
        self.assertEqual(self.alerts(), [])             # no false "backup missing" before the 10:00 download
        self.good_night(THU)
        self.run_at('morning', at(THU, 10, 5))
        self.run_at('afternoon', at(THU, 14))
        self.assertEqual(len(self.daily()), 3)          # Thursday's morning and its reminder still happen

    def test_a_missing_backup_alerts_at_two_once(self):
        self.downloads(at(WED, 13), ['saakh-db-2026-12-30: network dropped'])
        self.run_at('morning', at(WED, 10, 5))
        self.assertEqual(self.alerts(), [])             # at 10:05 GitHub may simply be late
        self.assertIn('tries again at 13:00', self.daily()[0][0])
        self.run_at('afternoon', at(WED, 14))
        self.run_at('afternoon', at(WED, 14, 30))
        self.checks(WED, 14, [35])
        self.assertEqual(len(self.alerts()), 1)
        self.assertIn("isn't on the server", self.alerts()[0])
        self.assertIn('network dropped', self.alerts()[0])

    def test_a_backup_alert_is_retried_when_discord_is_down_at_two(self):
        self.downloads(at(WED, 13))
        self.discord_down = True
        self.run_at('afternoon', at(WED, 14))
        self.discord_down = False
        self.checks(WED, 14, [5])
        self.assertEqual(len(self.alerts()), 1)
        self.assertIn("isn't on the server", self.alerts()[0])

    def test_missing_numbers_alert(self):
        self.backup(WED)
        self.downloads(at(WED, 13))
        self.run_at('afternoon', at(WED, 14))
        self.assertIn('health numbers are missing', self.alerts()[0])

    def test_late_bad_numbers_alert_at_two(self):
        self.backup(WED)
        self.downloads(at(WED, 13))
        self.run_at('morning', at(WED, 10, 5))           # GitHub was late: no numbers yet
        self.health(WED, database_bytes=400 * MB)
        self.run_at('afternoon', at(WED, 14))
        self.assertEqual(len(self.alerts()), 1)
        self.assertIn('400 MB', self.alerts()[0])

    def test_download_errors_with_nothing_missing_stay_quiet(self):
        self.good_night(WED)
        self.downloads(at(WED, 13), ['GitHub list failed: no answer'])
        self.run_at('afternoon', at(WED, 14))
        self.assertEqual(self.alerts(), [])

    def test_a_missing_sunday_photo_copy_alerts(self):
        self.good_night(SUNDAY)
        self.run_at('afternoon', at(SUNDAY, 14))
        self.assertIn("this Sunday's photo copy isn't on the server", self.alerts()[0])
        self.sent.clear()
        self.good_night(SUNDAY + dt.timedelta(days=7))
        self.backup(SUNDAY + dt.timedelta(days=7), 'photos', 'photos')
        self.run_at('afternoon', at(SUNDAY + dt.timedelta(days=7), 14))
        self.assertEqual(self.alerts(), [])

    def test_stopped_downloads_alert(self):
        self.backup(WED)
        self.health(WED)
        self.downloads(at(WED - dt.timedelta(days=3), 13))
        self.run_at('afternoon', at(WED, 14))
        self.assertIn('have not run since 27 Dec 13:00', self.alerts()[0])


class LiveChecks(unittest.TestCase):
    """check_site and check_database against a small fake site that answers like Cloudflare does."""

    def setUp(self):
        self.page, self.app_missing, self.seen = '<div id="root"></div><script src="/assets/index-A1.js"></script>', False, []
        self.db_answer = b'{"help_whatsapp": "x"}'
        test = self

        class H(http.server.BaseHTTPRequestHandler):
            def reply(self, code, body=b'', kind='text/html'):
                self.send_response(code)
                self.send_header('Content-Type', kind)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                if self.command != 'HEAD':
                    self.wfile.write(body)

            def do_GET(self):
                self.reply(200, test.page.encode())

            def do_HEAD(self):      # a missing file gets the main page, with 200, like the live site
                test.seen.append(self.path)
                self.reply(200, kind='text/html' if test.app_missing else 'text/javascript')

            def do_POST(self):
                test.seen.append(self.headers.get('apikey'))
                self.rfile.read(int(self.headers.get('Content-Length') or 0))
                self.reply(200, test.db_answer, 'application/json')

            def log_message(self, *args):
                pass

        server = http.server.HTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url = f'http://127.0.0.1:{server.server_port}'
        self.s = {'site': url + '/', 'supabase': url}
        self.root = Path(tempfile.mkdtemp())
        (self.root / 'secrets').mkdir()
        old = wd.ROOT
        self.addCleanup(setattr, wd, 'ROOT', old)
        wd.ROOT = self.root

    def test_the_site_needs_its_page_and_its_app_file(self):
        self.assertIsNone(wd.check_site(self.s))
        self.assertEqual(self.seen, ['/assets/index-A1.js'])
        self.app_missing = True
        self.assertIn('app file is missing', wd.check_site(self.s))
        self.page = '<h1>Cloudflare error</h1>'
        self.assertIn("without Saakh's app", wd.check_site(self.s))

    def test_the_database_check_needs_the_key_on_one_line_and_a_real_answer(self):
        with self.assertRaises(wd.SetupError):
            wd.check_database(self.s)
        (self.root / 'secrets/live-publishable-key').write_text('sb_publishable_A\nsb_publishable_B\n')
        with self.assertRaises(wd.SetupError) as e:
            wd.check_database(self.s)
        self.assertNotIn('sb_publishable', str(e.exception))
        (self.root / 'secrets/live-publishable-key').write_text('sb_publishable_test\n')
        self.assertIsNone(wd.check_database(self.s))
        self.assertEqual(self.seen, ['sb_publishable_test'])
        self.db_answer = b'<html>maintenance</html>'
        with self.assertRaises(ValueError):
            wd.check_database(self.s)


if __name__ == '__main__':
    unittest.main()
