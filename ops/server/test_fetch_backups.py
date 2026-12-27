"""Checks for fetch_backups.py: python3 -m unittest test_fetch_backups (from this folder)."""
import datetime as dt
import http.server
import io
import json
import os
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path

os.environ.setdefault('SAAKH_ROOT', tempfile.mkdtemp())
import fetch_backups as fb  # noqa: E402

D = dt.date


class Rules(unittest.TestCase):
    def test_names(self):
        self.assertEqual(fb.NAME.match('saakh-db-2026-12-26').groups(), ('db', '2026-12-26'))
        self.assertIsNone(fb.NAME.match('saakh-db-2026-12-26-extra'))
        self.assertEqual(fb.file_day('saakh-photos-2026-12-27.tar.age'), D(2026, 12, 27))
        self.assertIsNone(fb.file_day('saakh-db-2026-12-26.tar.age.part'))

    def test_old_copies_go_but_the_newest_always_stay(self):
        today = D(2027, 3, 1)
        days = [today - dt.timedelta(days=n) for n in range(0, 70)]
        gone = fb.to_remove(days, today, 56, 7)
        self.assertEqual(min(days) , min(gone))
        self.assertTrue(all(d < today - dt.timedelta(days=56) for d in gone))
        self.assertEqual(len(gone), 70 - 57)
        # The robot stopped long ago: the newest 7 are kept however old they are.
        stale = [D(2026, 1, n) for n in range(1, 11)]
        self.assertEqual(fb.to_remove(stale, today, 56, 7), set(stale[:3]))

    def test_one_copy_per_month(self):
        daily = [D(2026, 12, 25), D(2026, 12, 26), D(2027, 1, 2), D(2027, 1, 1)]
        self.assertEqual(fb.monthly_picks(daily, set()), [D(2026, 12, 25), D(2027, 1, 1)])
        self.assertEqual(fb.monthly_picks(daily, {'2026-12'}), [D(2027, 1, 1)])


class Unpack(unittest.TestCase):
    def zip_with(self, files):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            for name, data in files.items():
                z.writestr(name, data)
        path = Path(tempfile.mkdtemp()) / 'a.zip'
        path.write_bytes(buf.getvalue())
        return path

    def test_locked_file_is_kept(self):
        target = Path(tempfile.mkdtemp()) / 'saakh-db-2026-12-26.tar.age'
        fb.unpack(self.zip_with({'saakh-db-2026-12-26.tar.age': fb.AGE_HEADER + b'rest'}), '.tar.age', target)
        self.assertTrue(target.read_bytes().startswith(fb.AGE_HEADER))

    def test_an_unlocked_file_is_refused(self):
        target = Path(tempfile.mkdtemp()) / 'saakh-db-2026-12-26.tar.age'
        with self.assertRaises(RuntimeError):
            fb.unpack(self.zip_with({'saakh-db.tar.age': b'COPY public.people ...'}), '.tar.age', target)
        self.assertFalse(target.exists())
        self.assertEqual(list(target.parent.iterdir()), [])

    def test_unexpected_zip_contents_are_refused(self):
        target = Path(tempfile.mkdtemp()) / 'x.json'
        with self.assertRaises(RuntimeError):
            fb.unpack(self.zip_with({'a.json': '{}', 'b.json': '{}'}), '.json', target)

    def test_health_numbers_must_be_json(self):
        target = Path(tempfile.mkdtemp()) / 'saakh-health-2026-12-26.json'
        fb.unpack(self.zip_with({'saakh-health.json': json.dumps({'people': 1})}), '.json', target)
        self.assertEqual(json.loads(target.read_text())['people'], 1)


def zip_bytes(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buf.getvalue()


class TokenStaysWithGitHub(unittest.TestCase):
    """GitHub sends a signed download link on another host; our token must never go there."""

    def test_the_download_link_gets_no_token(self):
        seen = {}

        def server(handler):
            s = http.server.HTTPServer(('127.0.0.1', 0), handler)
            threading.Thread(target=s.serve_forever, daemon=True).start()
            self.addCleanup(s.server_close)
            self.addCleanup(s.shutdown)
            return s

        class Blob(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                seen['blob'] = self.headers.get('Authorization')
                body = zip_bytes({'saakh-db-2026-12-26.tar.age': fb.AGE_HEADER})
                self.send_response(200)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        blob = server(Blob)

        class Api(Blob):
            def do_GET(self):
                seen['api'] = self.headers.get('Authorization')
                self.send_response(302)
                self.send_header('Location', f'http://127.0.0.1:{blob.server_port}/signed')
                self.end_headers()

        api = server(Api)
        old, fb.API = fb.API, f'http://127.0.0.1:{api.server_port}'
        self.addCleanup(setattr, fb, 'API', old)
        dest = Path(tempfile.mkdtemp()) / 'a.zip'
        fb.download_zip(1, 'secret-token', dest)
        self.assertEqual(seen['api'], 'Bearer secret-token')
        self.assertIsNone(seen['blob'])
        self.assertTrue(zipfile.is_zipfile(dest))


class WholeRun(unittest.TestCase):
    """A full run on real folders, with GitHub replaced by a list."""

    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        for d in ('backups/daily', 'backups/monthly', 'backups/photos', 'health', 'logs', 'secrets'):
            (self.root / d).mkdir(parents=True)
        (self.root / 'secrets/github-token').write_text('t')
        old = fb.ROOT, fb.artifacts, fb.download_zip
        self.addCleanup(lambda: setattr(fb, 'ROOT', old[0]) or setattr(fb, 'artifacts', old[1])
                        or setattr(fb, 'download_zip', old[2]))
        fb.ROOT = self.root

    def test_downloads_keeps_and_tidies(self):
        daily = self.root / 'backups/daily'
        for n in range(1, 10):     # nine old nightly copies
            (daily / f'saakh-db-2026-01-0{n}.tar.age').write_bytes(fb.AGE_HEADER + b'old')
        (daily / 'saakh-db-2026-01-05.tar.age.part').write_bytes(b'half')     # left by a killed run
        listed = [
            {'id': 1, 'name': 'saakh-db-2026-12-26', 'created_at': '2026-12-26T01:00:00Z', 'expired': False},
            {'id': 2, 'name': 'saakh-db-2026-12-26', 'created_at': '2026-12-26T09:00:00Z', 'expired': False},
            {'id': 3, 'name': 'saakh-db-2026-12-25', 'created_at': '2026-12-25T09:00:00Z', 'expired': True},
            {'id': 4, 'name': 'saakh-health-2026-12-26', 'created_at': '2026-12-26T09:00:00Z', 'expired': False},
            {'id': 5, 'name': 'saakh-photos-2026-12-27', 'created_at': '2026-12-27T09:00:00Z', 'expired': False},
            {'id': 6, 'name': 'something-else', 'created_at': '2026-12-26T09:00:00Z', 'expired': False},
        ]
        files = {1: {'x.tar.age': fb.AGE_HEADER + b'early'}, 2: {'x.tar.age': fb.AGE_HEADER + b'late'},
                 4: {'saakh-health.json': '{"people": 3}'}}
        fb.artifacts = lambda token: listed

        def download(artifact_id, token, dest):
            if artifact_id not in files:
                raise OSError('network dropped')
            Path(dest).write_bytes(zip_bytes(files[artifact_id]))
        fb.download_zip = download

        self.assertEqual(fb.main(), 1)      # the photos copy failed...
        status = json.loads((self.root / 'logs/last-fetch.json').read_text())
        self.assertEqual(len(status['errors']), 1)
        self.assertIn('saakh-photos-2026-12-27', status['errors'][0])
        # ...but the rest arrived: the newest of the day, never the expired one
        self.assertTrue((daily / 'saakh-db-2026-12-26.tar.age').read_bytes().endswith(b'late'))
        self.assertFalse((daily / 'saakh-db-2026-12-25.tar.age').exists())
        self.assertTrue((self.root / 'health/saakh-health-2026-12-26.json').exists())
        self.assertFalse((daily / 'saakh-db-2026-01-05.tar.age.part').exists())
        # one copy per month, as a second name for the same file
        monthly = sorted(p.name for p in (self.root / 'backups/monthly').iterdir())
        self.assertEqual(monthly, ['saakh-db-2026-01-01.tar.age', 'saakh-db-2026-12-26.tar.age'])
        self.assertEqual((self.root / 'backups/monthly/saakh-db-2026-12-26.tar.age').stat().st_nlink, 2)
        # tidied despite the failed photos copy: the newest 7 stay, the two oldest went
        left = sorted(p.name for p in daily.iterdir())
        self.assertEqual(len(left), 7)
        self.assertNotIn('saakh-db-2026-01-01.tar.age', left)
        self.assertEqual(status['newest']['db'], '2026-12-26')

    def test_no_token_changes_nothing(self):
        (self.root / 'secrets/github-token').write_text('')
        (self.root / 'backups/daily/saakh-db-2020-01-01.tar.age').write_bytes(fb.AGE_HEADER)
        self.assertEqual(fb.main(), 1)
        self.assertTrue((self.root / 'backups/daily/saakh-db-2020-01-01.tar.age').exists())
        self.assertIn('no GitHub token', json.loads((self.root / 'logs/last-fetch.json').read_text())['errors'][0])

    def test_a_token_file_with_two_lines_is_refused_without_showing_it(self):
        (self.root / 'secrets/github-token').write_text('OLD-TOKEN\nNEW-TOKEN\n')
        asked = []
        fb.artifacts = lambda token: asked.append(token) or []
        self.assertEqual(fb.main(), 1)
        self.assertEqual(asked, [])
        for written in ('logs/last-fetch.json', 'logs/fetch.log'):
            self.assertNotIn('TOKEN', (self.root / written).read_text())


if __name__ == '__main__':
    unittest.main()
