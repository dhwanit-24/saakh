"""Checks for discord_bot.py: python3 -m unittest test_discord_bot (from this folder). Uses a fake Discord."""
import http.server
import json
import os
import tempfile
import threading
import unittest
from pathlib import Path

os.environ.setdefault('SAAKH_ROOT', tempfile.mkdtemp())
import discord_bot as db  # noqa: E402

OWNER, HERMYY = '111', '222'     # made up: the real IDs live only in the server's settings.json


class FakeDiscord(unittest.TestCase):
    """Each test lists the answers the fake Discord gives, in order, and reads back what it was sent."""

    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        (self.root / 'secrets').mkdir()
        (self.root / 'secrets/discord-token').write_text('secret-token\n')
        old = db.ROOT, db.API
        self.addCleanup(lambda: setattr(db, 'ROOT', old[0]) or setattr(db, 'API', old[1]))
        db.ROOT = self.root
        self.seen, self.answers = [], []
        db.API = f'http://127.0.0.1:{self.serve(self.handler()).server_port}/api/v10'

    def serve(self, handler):
        s = http.server.HTTPServer(('127.0.0.1', 0), handler)
        threading.Thread(target=s.serve_forever, daemon=True).start()
        self.addCleanup(s.server_close)
        self.addCleanup(s.shutdown)
        return s

    def handler(self):
        test = self

        class H(http.server.BaseHTTPRequestHandler):
            def answer(self):
                size = int(self.headers.get('Content-Length') or 0)
                test.seen.append({'method': self.command, 'path': self.path, 'headers': dict(self.headers),
                                  'body': json.loads(self.rfile.read(size)) if size else None})
                code, body, headers = test.answers.pop(0)
                data = body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_response(code)
                for k, v in headers.items():
                    self.send_header(k, v)
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = answer

            def log_message(self, *args):
                pass

        return H

    def test_post_signs_as_the_bot_and_never_pings(self):
        self.answers = [(200, {'id': '42'}, {})]
        self.assertEqual(db.post(123, '@everyone ' + 'x' * 3000), '42')
        req = self.seen[0]
        self.assertEqual((req['method'], req['path']), ('POST', '/api/v10/channels/123/messages'))
        self.assertEqual(req['headers']['Authorization'], 'Bot secret-token')
        self.assertTrue(req['headers']['User-Agent'].startswith('DiscordBot ('))
        self.assertEqual(req['body']['allowed_mentions'], {'parse': []})
        self.assertEqual(len(req['body']['content']), 2000)

    def test_a_reply_points_at_its_message(self):
        self.answers = [(200, {'id': '43'}, {})]
        db.post(123, 'second reminder', reply_to=42)
        self.assertEqual(self.seen[0]['body']['message_reference'], {'message_id': '42', 'fail_if_not_exists': False})

    def test_only_the_owners_tick_counts(self):
        self.answers = [(200, [{'id': HERMYY}], {}), (200, [{'id': HERMYY}, {'id': OWNER}], {}), (200, [], {})]
        self.assertFalse(db.ticked_by(1, 2, OWNER))
        self.assertTrue(db.ticked_by(1, 2, OWNER))
        self.assertFalse(db.ticked_by(1, 2, OWNER))
        self.assertEqual(self.seen[0]['path'], '/api/v10/channels/1/messages/2/reactions/%E2%9C%85?limit=100')

    def test_too_fast_waits_once_then_gives_up(self):
        self.answers = [(429, {'retry_after': 0}, {'Retry-After': '0'}), (200, {'id': '7'}, {})]
        self.assertEqual(db.post(1, 'hi'), '7')
        self.answers = [(429, {}, {'Retry-After': '0'}), (429, {}, {'Retry-After': '0'})]
        with self.assertRaises(db.DiscordError):
            db.post(1, 'hi')
        self.assertEqual(len(self.seen), 4)     # two tries each time, never a third

    def test_errors_never_show_the_token(self):
        self.answers = [(401, {'message': '401: Unauthorized', 'code': 0}, {})]
        with self.assertRaises(db.DiscordError) as e:
            db.post(1, 'hi')
        self.assertIn('401', str(e.exception))
        self.assertNotIn('secret-token', str(e.exception))

    def test_a_redirect_never_carries_the_token_away(self):
        elsewhere = []

        class Elsewhere(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                elsewhere.append(self.headers.get('Authorization'))
                self.send_response(200)
                self.send_header('Content-Length', '2')
                self.end_headers()
                self.wfile.write(b'[]')

            def log_message(self, *args):
                pass

        other = self.serve(Elsewhere)
        # A GET with a 302 is the kind of redirect Python would follow, header and all, without the guard.
        self.answers = [(302, {}, {'Location': f'http://127.0.0.1:{other.server_port}/steal'})]
        with self.assertRaises(db.DiscordError):
            db.ticked_by(1, 2, OWNER)
        self.assertEqual(elsewhere, [])

    def test_a_token_file_with_two_lines_is_refused_without_showing_it(self):
        (self.root / 'secrets/discord-token').write_text('OLD-TOKEN\nNEW-TOKEN\n')
        with self.assertRaises(db.DiscordError) as e:
            db.post(1, 'hi')
        self.assertNotIn('TOKEN', str(e.exception))
        self.assertIn('one line', str(e.exception))     # says what to fix
        self.assertEqual(self.seen, [])

    def test_an_unreadable_answer_is_a_discord_error(self):
        self.answers = [(200, b'<html>busy</html>', {})]
        with self.assertRaises(db.DiscordError):
            db.post(1, 'hi')

    def test_ids_must_be_numbers(self):
        for bad in ('../../users/@me', '1/messages', '', '١٢٣', '1²'):
            with self.assertRaises(ValueError):
                db.post(bad, 'hi')
        with self.assertRaises(ValueError):
            db.ticked_by(1, 2, 'hermyy')
        self.assertEqual(self.seen, [])

    def test_no_token_sends_nothing(self):
        (self.root / 'secrets/discord-token').write_text('')
        with self.assertRaises(db.DiscordError) as e:
            db.post(1, 'hi')
        self.assertIn('no Discord token', str(e.exception))
        self.assertEqual(self.seen, [])


if __name__ == '__main__':
    unittest.main()
