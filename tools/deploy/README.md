# Preview deploys

`deploy.py` does the preview's go-live routine: build, trial, swap, check, roll back. Only the supervisor runs it,
on the iMac. It needs Python 3.10+, git, npm, tar, rsync and ps, and nothing from pip.

It never pushes, never touches the password gates or the tunnels, and has no scheduled job.

## The live app (8023)

```sh
export PATH=<node-24-folder>/bin:$PATH     # if Node 24 is not on PATH
ROOT=<live-folder>                          # holds app/, data/, serve.py and venv-next/
REL=<releases-folder>/<sha>                 # any new folder

python3 tools/deploy/deploy.py build --repo <repo> --ref <sha> --out $REL --scan-test $ROOT/app/frontend/dist/scan-test
python3 tools/deploy/deploy.py trial   --root $ROOT --port 8023 --release $REL --trial-port 8033
python3 tools/deploy/deploy.py go-live --root $ROOT --port 8023 --release $REL
python3 tools/deploy/deploy.py rollback --root $ROOT --port 8023     # only if needed
```

- **build** makes a release folder that holds `app/` (`backend/` and `frontend/dist/`) and `release.json`. It uses
  exactly what is committed at `--ref` and writes the commit to `frontend/dist/.build-commit`. That
  is the one place the running commit is read from (`/.build-commit`, and `/api/health` once it reports it).
- **trial** runs the release on a spare port with a copy of the data, then deletes that copy. It says if the release
  upgrades the database. The server's log stays in the release folder as `trial.log`.
- **go-live** refuses a release that has not passed a trial, or changed after it. It copies the data while the app
  runs, waits for 90 s without writes and no photo being processed, stops the app, tops up and verifies the copy,
  swaps, starts and checks. It prints how long the app was down.
- **A changed serve.py**: put it in the release folder before the trial. Rollback puts the old one back.

Exit codes: 0 done, 1 failed, 3 stopped for a person to decide.

## The live app as a service on a Unix socket

Where the app is the systemd service `studio-app@live` and listens on no port, use `--service` instead of `--port`.
`--root` is `/srv/studio/live`, and everything follows from it: the service's name, `run/app.sock` in it, `app.env` in
place of `serve.py`, and the folder `trial` beside it, which `studio-app@trial` runs from.

```sh
# the release is built elsewhere, as above, and copied to a folder the app's user owns, such as /srv/studio/releases
sudo python3 tools/deploy/deploy.py trial    --root /srv/studio/live --service --release /srv/studio/releases/<sha>
sudo python3 tools/deploy/deploy.py go-live  --root /srv/studio/live --service --release /srv/studio/releases/<sha>
sudo python3 tools/deploy/deploy.py rollback --root /srv/studio/live --service     # only if needed
sudo python3 tools/deploy/deploy.py check    unix:/srv/studio/live/run/app.sock: COUNT --commit <sha>
sudo python3 tools/deploy/deploy.py prune    --root /srv/studio/live
```

- It needs sudo to start and stop the service. All other work is done as the user that owns `--root`, so the app can
  write to what a rollback puts back. It refuses a root folder that belongs to root.
- **trial** copies the data into the trial folder and empties that again. It stops if the folder already holds data, if the
  trial service is running, or if a photo is being processed. The trial's `app.env` is written from the live one, or
  from the release's if it brings a changed one, with the paths changed. It refuses settings whose `STUDIO_UPLOAD_DIR` is anything
  but `data` in the root folder. Models may be elsewhere.
- The Python environment is shared and not part of a release. If a release needs other packages, update it first, and
  only in a way the running version can live with.
- The server's log is in `journalctl -u studio-app@live`. systemd ends a service that doesn't stop in time.

The checklist below is the same, with `--service` in place of `--port 8023`.

## Go-live checklist, for when the user isn't around

`ROOT` and `REL` are as above. **Being away is not an OK.** Without the user, never go live with something they haven't
approved, never use `--restore-data` and never use `prune --delete`: leave it and ask.

**Before: go live only if every answer is yes**

1. Has the user approved everything in this commit, and is it merged to main with its checks green?
2. Did `trial` end with "trial passed" for this release, on this computer?
3. Did `trial` say nothing about upgrading the database? If it did, wait for the user: going back would then lose
   whatever they added since.
4. Is nobody using or testing the app? It is down for a short while during the swap.
5. Can you stay for the checks afterwards?

```sh
python3 tools/deploy/deploy.py go-live --root $ROOT --port 8023 --release $REL
```

**After: by exit code**

| Exit code | Meaning | Do |
|---|---|---|
| 0 | Live and checked | The checks below |
| 1 | Failed | Read the last lines: they say if nothing was changed or the previous version is running again. Run `check`. Don't try again until the cause is known |
| 3 | The new version is unhealthy and upgraded the database | Change nothing, and ask the user |

1. Run the check again after a few minutes. `COUNT` is `images` in the newest `backups/before-*/manifest.json`; a
   different number is fine if the user added or deleted photos since.

   ```sh
   python3 tools/deploy/deploy.py check http://127.0.0.1:8023 COUNT --commit <sha>
   ```
2. Open the app and look: photos show, one opens in the editor, the save sheet opens. Don't edit or delete the
   user's photos.
3. Tell the user the commit, how long the app was down, and what changed for them.

**Roll back if** `check` fails twice in a row, photos are missing or don't open, or adding, editing or saving is broken.
For something small, such as wording or spacing, leave it and report it.

```sh
python3 tools/deploy/deploy.py rollback --root $ROOT --port 8023
```

If it ends with exit code 0, run `check` with the previous commit and tell the user. If it stops with exit code 3,
nothing was changed: it needs the user's decision, so ask and wait.

## When something goes wrong

| What happened | What the script does |
|---|---|
| The trial fails, or the app stays busy | Nothing live was touched |
| The swap fails halfway | Starts the previous version again |
| The new version is unhealthy, same database version | Goes back to the previous app and keeps the current data |
| The new version is unhealthy and upgraded the database | Stops with exit code 3 and leaves the new version in place |

An older app refuses a newer database, so going back over an upgrade means restoring the backup. That loses
whatever was added since. **Ask the user first**, then run `rollback` with `--restore-data`. It restores the library
and the photo files together, so no record points to a file the newer version deleted. The newer data is kept in
`data-after-<commit>-<time>`.

Without `--restore-data` the photo files stay as they are now, matching the current library. If a new version
damaged files without upgrading the database, use `--restore-data` too.

Only the last go-live can be rolled back. `--restore-data` also brings back photos the user deleted after the backup.

## Old copies of the photos

Backups and `data-after-*` hold the user's photos, including ones since deleted in the app. Nothing removes them
automatically, so look regularly:

```sh
python3 tools/deploy/deploy.py prune --root $ROOT                     # lists copies older than 7 days; deletes nothing
python3 tools/deploy/deploy.py prune --root $ROOT --delete NAME...    # permanent
```

**The user must confirm every `--delete` first**: show them the list with its sizes and photo counts. It deletes only
the names given, and refuses all of them if one is not in the list. The backup a rollback would use is marked in the
list; deleting it by name means the running release can no longer be rolled back. `app-prev-*` and `app-failed-*` hold
no photos and are not listed: clear them by hand.

## The feature preview (8024)

```sh
python3 tools/deploy/deploy.py preview-rebuild cloud/catalog-print cloud/split-review cloud/garage-page \
  --root <feature-preview-folder> --port 8024 --trial-port 8034 \
  --clone <a clone kept only for this> --releases <releases-folder> \
  --flag VITE_PRINT_CATALOG=1 --flag VITE_SPLIT_REVIEW=1 --flag VITE_GARAGE_PAGE=1
```

It resets the clone's `preview` branch to `origin/main`, merges the branches in order, then builds, trials and goes
live as above. **Without `--continue`, earlier local work on that `preview` branch is dropped**, so use a clone kept
only for this. At a conflict it stops, names the files and leaves the running preview alone. Resolve and commit in the
clone (never push), then run the same command with `--continue`.

## Tests

```sh
python -m pytest tools/deploy
```

They run real processes, SQLite, rsync and git against a small stand-in for the app, and one for `systemctl`. CI runs
them when `tools/deploy/` changes (`deploy-tests` in `.github/workflows/ci.yml`).
