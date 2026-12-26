#!/bin/bash
# Saakh on the owner's home server: the 'saakh' account, /srv/saakh, and the morning backup copy.
# Safe to run again: it adds what's missing and refreshes the program files; it never touches the backups,
# the logs or the token. Run from this folder: sudo bash install.sh
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }

id saakh > /dev/null 2>&1 || useradd --system --home-dir /srv/saakh --no-create-home --shell /usr/sbin/nologin saakh

install -d -o root -g saakh -m 0750 /srv/saakh
for d in backups backups/daily backups/monthly backups/photos health logs; do
  install -d -o saakh -g saakh -m 2750 "/srv/saakh/$d"     # new files keep the saakh group, so the owner can read them
done
install -d -o saakh -g saakh -m 0700 /srv/saakh/secrets
[ -e /srv/saakh/secrets/github-token ] || install -o saakh -g saakh -m 0600 /dev/null /srv/saakh/secrets/github-token
install -d -o root -g root -m 0755 /srv/saakh/watchdog
install -o root -g root -m 0644 fetch_backups.py test_fetch_backups.py /srv/saakh/watchdog/
install -o root -g root -m 0644 README.md /srv/saakh/README.md
install -o root -g root -m 0644 saakh-fetch.service saakh-fetch.timer /etc/systemd/system/

# The owner can read (not change) the backups, e.g. to copy one to the pendrive. Takes effect at the next login.
owner="${SUDO_USER:-}"
[ -n "$owner" ] && [ "$owner" != root ] && usermod -aG saakh "$owner"

systemctl daemon-reload
systemctl enable --now saakh-fetch.timer
systemctl list-timers saakh-fetch.timer --no-pager
echo "Done. Log out and back in once before reading /srv/saakh (your login joins the saakh group at its next start)."
