#!/bin/bash
# Saakh on the owner's home server: the 'saakh' account, /srv/saakh, the morning backup copy and the watchdog.
# Safe to run again: it adds what's missing and refreshes the program files; it never touches the backups,
# the logs, the tokens or settings.json. Run from this folder: sudo bash install.sh
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }

id saakh > /dev/null 2>&1 || useradd --system --home-dir /srv/saakh --no-create-home --shell /usr/sbin/nologin saakh

install -d -o root -g saakh -m 0750 /srv/saakh
for d in backups backups/daily backups/monthly backups/photos health logs; do
  install -d -o saakh -g saakh -m 2750 "/srv/saakh/$d"     # new files keep the saakh group, so the owner can read them
done
install -d -o saakh -g saakh -m 0700 /srv/saakh/secrets
for t in github-token discord-token live-publishable-key; do
  [ -e "/srv/saakh/secrets/$t" ] || install -o saakh -g saakh -m 0600 /dev/null "/srv/saakh/secrets/$t"
done
install -d -o root -g root -m 0755 /srv/saakh/watchdog
install -o root -g root -m 0644 fetch_backups.py test_fetch_backups.py discord_bot.py test_discord_bot.py \
  watchdog.py test_watchdog.py /srv/saakh/watchdog/
install -o root -g root -m 0644 README.md /srv/saakh/README.md
# The IDs the bot posts to (not secret, kept off GitHub); never replaced once filled in.
[ -e /srv/saakh/settings.json ] || install -o root -g saakh -m 0640 settings.example.json /srv/saakh/settings.json
install -o root -g root -m 0644 saakh-fetch.service saakh-fetch.timer saakh-watchdog@.service saakh-check.timer \
  saakh-morning.timer saakh-afternoon.timer /etc/systemd/system/

# The owner can read (not change) the backups, e.g. to copy one to the pendrive. Takes effect at the next login.
owner="${SUDO_USER:-}"
[ -n "$owner" ] && [ "$owner" != root ] && usermod -aG saakh "$owner"

systemctl daemon-reload
systemctl enable --now saakh-fetch.timer saakh-check.timer saakh-morning.timer saakh-afternoon.timer
systemctl list-timers 'saakh-*' --no-pager
grep -q 'ID' /srv/saakh/settings.json && echo "Fill in the Discord IDs: sudo nano /srv/saakh/settings.json"
echo "Done. Log out and back in once before reading /srv/saakh (your login joins the saakh group at its next start)."
