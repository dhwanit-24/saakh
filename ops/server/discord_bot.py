#!/usr/bin/env python3
"""Saakh: post to the owner's Discord as the 'Saakh watchdog' bot, and see whether the owner ticked ✅.

Plain HTTPS calls to Discord's API: no library, nothing running all day. The bot token is in
secrets/discord-token; the channel and owner IDs are in settings.json (not secret, kept off GitHub).
The watchdog imports this. By hand (as the saakh account):
  python3 discord_bot.py test     posts one test message to each channel
  python3 discord_bot.py check    says whether the owner has ticked ✅ on the daily test message
"""
import http.client
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(os.environ.get('SAAKH_ROOT', '/srv/saakh'))
API = 'https://discord.com/api/v10'
TICK = '✅'
# Discord blocks HTTP clients without a User-Agent of this form.
USER_AGENT = 'DiscordBot (https://saakh.dhwanitt.workers.dev, 1.0) saakh-watchdog'


class DiscordError(Exception):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None     # a redirect would carry the token to another address: refuse it instead


OPENER = urllib.request.build_opener(_NoRedirect)


def settings():
    return json.loads((ROOT / 'settings.json').read_text(encoding='utf-8'))['discord']


def _token():
    path = ROOT / 'secrets' / 'discord-token'
    token = path.read_text().strip() if path.exists() else ''
    if not token:
        raise DiscordError('no Discord token yet: put it in secrets/discord-token (see README.md)')
    if len(token.split()) != 1:     # a second line would break the web header, and Python's error would show it
        raise DiscordError('secrets/discord-token must hold only the token, on one line')
    return token


def _id(value):
    """Discord IDs are plain numbers; anything else must never reach a web address."""
    text = str(value)
    if not (text.isascii() and text.isdigit()):
        raise ValueError(f'not a Discord ID: {text!r}')
    return text


def call(method, path, body=None):
    token = _token()
    data = None if body is None else json.dumps(body).encode()
    for attempt in range(2):
        req = urllib.request.Request(API + path, data=data, method=method, headers={
            'Authorization': f'Bot {token}', 'User-Agent': USER_AGENT, 'Content-Type': 'application/json'})
        try:
            with OPENER.open(req, timeout=20) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt == 0:      # too fast: wait as told (at most 30 s), then once more
                try:
                    wait = float(e.headers.get('Retry-After') or 1)
                except ValueError:
                    wait = 1
                e.close()
                time.sleep(min(max(wait, 0), 30))
                continue
            detail = e.read(300).decode('utf-8', 'replace')
            e.close()
            raise DiscordError(f'Discord answered {e.code} to {method} {path.split("?")[0]}: {detail}') from None
        except OSError as e:
            raise DiscordError(f'could not reach Discord: {e}') from None
        except http.client.HTTPException as e:
            raise DiscordError(f'Discord\'s answer was cut off ({type(e).__name__})') from None
        except ValueError:
            raise DiscordError('Discord\'s answer could not be read') from None
    raise DiscordError(f'Discord kept saying "too fast" to {method} {path.split("?")[0]}')


def post(channel_id, text, reply_to=None):
    """Post a message (as a reply, if reply_to is a message ID) and return its ID. Mentions never ping anyone."""
    body = {'content': text[:2000], 'allowed_mentions': {'parse': []}}
    if reply_to:
        body['message_reference'] = {'message_id': _id(reply_to), 'fail_if_not_exists': False}
    return call('POST', f'/channels/{_id(channel_id)}/messages', body)['id']


def ticked_by(channel_id, message_id, user_id):
    """True once that person has added ✅ to the message. Anyone else's ✅ (hermyy's too) doesn't count."""
    who = _id(user_id)
    users = call('GET', f'/channels/{_id(channel_id)}/messages/{_id(message_id)}/reactions/'
                        f'{urllib.parse.quote(TICK)}?limit=100')
    return any(u.get('id') == who for u in users)


def main(args):
    s = settings()
    saved = ROOT / 'logs' / 'discord-test.json'
    if args == ['test']:
        me = call('GET', '/users/@me')
        alert = post(s['alerts_channel'], 'Test from Saakh watchdog: alerts will arrive here. Nothing is wrong.')
        daily = post(s['daily_channel'], 'Test from Saakh watchdog: the daily summary will arrive here. '
                                         'Please tick ✅ on this message.')
        saved.write_text(json.dumps({'alerts': alert, 'daily': daily}), encoding='utf-8')
        print(f'signed in as {me["username"]}; posted to both channels')
        return 0
    if args == ['check']:
        daily = json.loads(saved.read_text(encoding='utf-8'))['daily']
        print('your ✅ is there' if ticked_by(s['daily_channel'], daily, s['owner_user']) else 'no ✅ from you yet')
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except (DiscordError, OSError, KeyError, ValueError) as e:
        print(f'FAILED: {e}', file=sys.stderr)
        sys.exit(1)
