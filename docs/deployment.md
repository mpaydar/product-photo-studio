# Deployment notes

For when hosting is chosen. The local preview runs from a development environment; a server needs its own.

## Python environment

Make one virtual environment for the server, owned by its service user, from the locked, hashed files:

```sh
python3.12 -m venv /srv/photo-studio/venv
/srv/photo-studio/venv/bin/pip install --require-hashes -r backend/requirements.txt
# The smart camera check's names (optional): the detector runtime, ai-edge-litert.
# --no-deps is needed: the lock is complete, and ai-edge-litert asks for a package that refuses Python 3.11+.
/srv/photo-studio/venv/bin/pip install --require-hashes --no-deps -r backend/requirements-detector.txt
/srv/photo-studio/venv/bin/python -c "import ai_edge_litert.interpreter"  # must not fail
```

- Install the runtime into the server's own environment, not via `PYTHONPATH` to another folder. Both
  processes import it: the server checks it is there, and the spawned model process runs the detector. A
  `PYTHONPATH` set inside a start script after Python started reaches only the model process.
- Without ai-edge-litert the check still runs and finds the same things, but names none ("Something here").
  The start-up log shows which model files are set.

## Model files

Not in git. Put them in a folder the service user can read, and point the settings in the README at them:
`STUDIO_MODEL_FILE` (required), `STUDIO_TAP_MODEL_DIR`, `STUDIO_DETECTOR_FILE`, and `STUDIO_LAMA_FILE` if
IOPaint is installed. Each file is checked by its sha256; a wrong file answers 503 `model_unavailable`.

- The LaMa weights' release states no licence: settle that before serving them commercially.

## Memory

Models load when first used and unload when idle. All three loaded together need about 4.9 GB free
(`STUDIO_MODEL_MEMORY_MB` 2800, `STUDIO_TAP_MEMORY_MB` 1500, `STUDIO_DETECTOR_MEMORY_MB` 600). With less, photos
wait for memory instead of failing.

## Disk

Single photos are kept 7 days after their last use (`STUDIO_RETENTION_HOURS`, default 168), batches 7 days
after they finish, collages 30 days. Size the disk for a week of uploads; the library refuses new files when
the disk is nearly full rather than failing midway.

## Library upgrades

`library.db` is upgraded on the first start of a newer version (`PRAGMA user_version`). An older version
refuses a newer database, so copy the library folder before upgrading. Schema 5 (collages) only adds tables:
after a rollback to schema 4 code, `PRAGMA user_version = 4` with the server stopped is enough. Schema 6 (waiting
time: progress steps, the first guess, listing drafts) only adds columns and a table: `PRAGMA user_version = 5`
for schema 5 code.

## Licences

`THIRD_PARTY_NOTICES.md` and `LICENSES/` cover the models, fonts and frontend libraries. Before a server is
distributed or handed to others, add the server's Python libraries too: the packages in the server lock
(`backend/requirements-server.txt`, PR #19), e.g. onnxruntime, opencv-python-headless, rembg, numba/llvmlite and
scipy. Running the server only for our own site does not require this; shipping it to anyone else does.
