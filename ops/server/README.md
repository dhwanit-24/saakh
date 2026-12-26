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
| `logs/` | `fetch.log`: every download and removal. `last-fetch.json`: the latest run, for the watchdog |
| `secrets/` | `github-token` (read-only, this repo's Actions only). Only `saakh` can read it |

**Every backup here is locked.** This server never has the key that opens them. Open a copy only on your PC,
with your key (steps in `docs/backup-restore.md` on the PC).

**When it runs:** 8:00, 10:00 and 13:00, and after a restart if it missed one. GitHub's nightly backup can start
hours late, so the later runs pick it up.

**Useful commands** (from your own login):
- Run it now: `sudo systemctl start saakh-fetch.service`
- What happened: `tail -n 20 /srv/saakh/logs/fetch.log`
- Next runs: `systemctl list-timers saakh-fetch.timer`
- Replace the GitHub token (it isn't shown as you type):
  `read -rs T && printf '%s' "$T" | sudo tee /srv/saakh/secrets/github-token > /dev/null; unset T`

**A copy that is refused or fails** is tried again at the next run while GitHub still has it (30 days; photos 13).
To stop a bad one being retried, delete it in GitHub → Actions → that run → Artifacts.

**Rebuild** (if this laptop is replaced): copy `ops/server/` from the Saakh project, then `sudo bash install.sh`,
then put the GitHub token back. **Log out and back in once** before reading the backups: your login gets read
access to them only from its next start.
