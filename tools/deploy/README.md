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

They run real processes, SQLite, rsync and git against a small stand-in for the app. CI runs
them when `tools/deploy/` changes (`.github/workflows/deploy-tests.yml`).
