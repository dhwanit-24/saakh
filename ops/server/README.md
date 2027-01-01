# Saakh on this server

Everything Saakh keeps here lives in `/srv/saakh`. It belongs to the `saakh` account, which can't log in.
Your own account can read the backups (to copy them to the pendrive) but can't change them.

| Folder | What's in it |
|---|---|
| `backups/daily/` | Every night's database copy, kept 8 weeks |
| `backups/monthly/` | The first copy of each month, kept 12 months |
| `backups/photos/` | The weekly photo copy, kept 8 weeks |
| `health/` | Each night's numbers: sizes and counts, no names |
| `watchdog/` | The programs (owned by root, so the `saakh` account can't change them) |
| `logs/` | `fetch.log`: every download and removal. `last-fetch.json`: the latest download run. `watchdog.log`: every alert and message. `watchdog.json`: what the watchdog remembers |
| `secrets/` | `github-token` (read-only, this repo's Actions only), `discord-token` (the Saakh watchdog bot) and `live-publishable-key` (the live site's public key, for the database check). Only `saakh` can read them |
| `settings.json` | The Discord IDs (`#saakh-alerts`, `#saakh-daily`, your own user ID: only your ✅ counts) and the live addresses. Not secret, kept off GitHub |

**Every backup here is locked.** This server never has the key that opens them. Open a copy only on your PC,
with your key (steps in `docs/backup-restore.md` on the PC).

**When things run** (nothing runs in between):
- **Every 5 minutes:** the live site opens and the live database answers (this also keeps the free Supabase project
  awake), and there's room on this server. Two failures in a row post one alert in `#saakh-alerts`, and one more
  message when it works again. When this server's own internet is down, nothing is counted.
- **8:00, 10:00, 13:00:** last night's backup is copied from GitHub (it can start hours late).
- **10:05:** the day's summary and tasks in `#saakh-daily`. Tick ✅ on it when done.
- **14:00:** a second reminder if there's no ✅ from you; an alert if last night's backup still isn't here.
- After a power cut, a missed 10:05 or 14:00 run happens as soon as the server is back.

**No morning message means: look at this server.** It's the one thing the watchdog can't report itself.

**Security updates install by themselves, but never restart the server.** When the 10:05 message says "A restart is
waiting for security updates", run `sudo reboot` at a quiet time (not around 10:00 or 14:00). Everything starts again by
itself; a missed 10:05 or 14:00 run happens right after.

**Useful commands** (from your own login):
- What happened: `tail -n 20 /srv/saakh/logs/watchdog.log` and `tail -n 20 /srv/saakh/logs/fetch.log`
- Next runs: `systemctl list-timers 'saakh-*'`
- Copy the backups now: `sudo systemctl start saakh-fetch.service`
- Run a check now: `sudo systemctl start saakh-watchdog@check.service`
- Replace a secret (it isn't shown as you type); use `github-token`, `discord-token` or `live-publishable-key`:
  `read -rs T && printf '%s' "$T" | sudo tee /srv/saakh/secrets/github-token > /dev/null; unset T`
- Test the Discord bot: `sudo -u saakh python3 /srv/saakh/watchdog/discord_bot.py test`, then tick ✅ on the
  #saakh-daily test message and run the same with `check`

**A copy that is refused or fails** is tried again at the next run while GitHub still has it (30 days; photos 13).
To stop a bad one being retried, delete it in GitHub → Actions → that run → Artifacts.

**Rebuild** (if this laptop is replaced): copy `ops/server/` from the Saakh project, then `sudo bash install.sh`,
then put the three secrets back and fill in `settings.json` (`sudo nano /srv/saakh/settings.json`). **Log out
and back in once** before reading the backups: your login gets read access to them only from its next start.
