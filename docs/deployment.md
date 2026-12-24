# Deployment notes

For when hosting is chosen. The local preview runs from a development environment; a server needs its own.

## Python environment

Make one virtual environment for the server, owned by its service user, from the locked, hashed server set
(`backend/requirements-server.txt`: the backend, rembg on onnxruntime, and the detector runtime, pinned to the
versions the preview runs):

```sh
python3.12 -m venv /srv/photo-studio/venv
# --no-deps is needed: the lock is complete, and ai-edge-litert asks for a package that refuses Python 3.11+
/srv/photo-studio/venv/bin/pip install --require-hashes --no-deps -r backend/requirements-server.txt
/srv/photo-studio/venv/bin/python -c "import ai_edge_litert.interpreter, onnxruntime, rembg"  # must not fail
```

`pip check` then reports that ai-edge-litert wants backports-strenum: expected, it is only used below 3.11.
`requirements.txt` lists the backend's direct needs without versions; it is not for servers. Tested on this
project's computer (no AVX) with Python 3.12.16: a real cutout and the detector, in both processes.

- Install the runtime into the server's own environment, not via `PYTHONPATH` to another folder. Both
  processes import it: the server checks it is there, and the spawned model process runs the detector. A
  `PYTHONPATH` set inside a start script after Python started reaches only the model process.
- Without ai-edge-litert the check still runs and finds the same things, but names none ("Something here").
  The start-up log shows which model files are set.
- Pillow must have Raqm (text shaping), as the Linux wheels in the lock do: check with
  `python -c "from PIL import features; print(features.check_feature('raqm'))"`. Without it, text in saved
  pictures is spaced slightly differently from the editor, and the start-up log warns "Pillow has no Raqm".

## Model files

Not in git. Put them in a folder the service user can read, and point the settings in [Configuration](configuration.md) at them:
`STUDIO_MODEL_FILE` (required), `STUDIO_TAP_MODEL_DIR`, `STUDIO_DETECTOR_FILE`, and `STUDIO_LAMA_FILE` if
IOPaint is installed. Each file is checked by its sha256; a wrong file answers 503 `model_unavailable`.

- `STUDIO_OCR_DIR`: reading text on labels and screens (docs/text-api.md). A folder with rapidocr 3.10.1's
  `PP-OCRv6_det_small.onnx`, `PP-OCRv6_rec_small.onnx` and `ch_ppocr_mobile_v2.0_cls_mobile.onnx` (31 MB,
  Apache-2.0, from RapidOCR's own model release; hashes in text_read.py). Without it, text answers "unavailable".

- The LaMa weights' release states no licence: settle that before serving them commercially.

## Memory

Models load when first used and unload when idle. All three loaded together need about 4.9 GB free
(`STUDIO_MODEL_MEMORY_MB` 2800, `STUDIO_TAP_MEMORY_MB` 1500, `STUDIO_DETECTOR_MEMORY_MB` 600). With less, photos
wait for memory instead of failing. Reading text asks for `STUDIO_OCR_MEMORY_MB` (1000: measured peak 836 MB on
an i3-550 for a dense label; 25 s upright, 72 s with the turned reads; 6 s and 18 s on a newer
CPU). Reading every photo when idle waits until no photo waits for its cutout and no seller has made a request
for 60 s; a seller's own "Hide serials" goes at once.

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

Before every upgrade the app keeps a copy of the database as the older version left it, beside `library.db` in the
library folder: `library.db.before-vN-<UTC time>`, such as `library.db.before-v9-20261224T021500Z`. A copy is never
overwritten. An upgrade that fails removes the copy it just made, and no other, if it is certain that nothing in
`library.db` changed; after a crash or in any doubt the copy stays. The photos are files in the same folder
and aren't copied. The copies are the sellers' data like `library.db` and have its permissions: leave them out of
anything copied off the computer. Each takes about as much space as `library.db`, and the app never deletes them:
delete one by hand once the new version has run well and you won't go back to before it.

Schema 10 (the first-photo question) only adds a column with a default and a table, and the app names its columns when
it writes: after a rollback to schema 9 code, `PRAGMA user_version = 9` with the server stopped is enough, and a later
upgrade works again (every photo then counts as from before the question). To undo everything instead, stop the server
and put the newest `library.db.before-v9-…` back as `library.db`, removing `library.db-wal` and `library.db-shm`;
photos added since that upgrade are then missing from the library.
