"""Batches of photos, stored in SQLite with the images as files next to it.

This is the only module that reads or writes batch data. Every method called for a user takes
the owner and checks it. Files go through _path/_put only, so they could move to object storage.
"""
import json
import logging
import os
import secrets
import shutil
import sqlite3
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator, Optional

from backend.errors import ApiError

logger = logging.getLogger(__name__)

MAX_PHOTOS = 300
MAX_BATCH_BYTES = 5 * 1024**3
MIN_FREE_BYTES = 5 * 1024**3
MAX_ATTEMPTS = 2  # one automatic retry
DAY = 24 * 3600
FINISHED_RETENTION = 7 * DAY
UNFINISHED_RETENTION = 30 * DAY
EXPORT_RETENTION = DAY
RETRYABLE = {"processing_failed"}
MESSAGES = {
    "processing_failed": "Processing this photo failed.",
    "source_unreadable": "The stored photo could not be read. Upload it again.",
}

_SCHEMA = """
CREATE TABLE IF NOT EXISTS batches (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'active', model TEXT NOT NULL,
    marketplaces TEXT NOT NULL, look TEXT, revision INTEGER NOT NULL DEFAULT 0,
    created REAL NOT NULL, last_activity REAL NOT NULL, last_claim REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS batches_owner ON batches (owner, created);
CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES batches ON DELETE CASCADE,
    client_key TEXT NOT NULL, upload_bytes INTEGER NOT NULL, name TEXT NOT NULL, relative_path TEXT,
    position INTEGER NOT NULL, taken_at TEXT, width INTEGER NOT NULL, height INTEGER NOT NULL,
    ext TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
    review TEXT NOT NULL DEFAULT 'unreviewed', cutout INTEGER, revision INTEGER NOT NULL,
    stored_bytes INTEGER NOT NULL, seconds REAL, finished REAL, UNIQUE (batch_id, client_key)
);
CREATE INDEX IF NOT EXISTS photos_state ON photos (batch_id, state, position);
CREATE TABLE IF NOT EXISTS removed_photos (
    photo_id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES batches ON DELETE CASCADE, revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS exports (
    id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES batches ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'waiting', plan TEXT NOT NULL, skipped TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL, stored_bytes INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL
);
"""


@dataclass
class Job:
    """One photo for a model to process. Finish it with submit() or fail()."""
    photo_id: str
    batch_id: str
    model: str
    source: Path


def not_found(what: str) -> ApiError:
    return ApiError(404, "not_found", f"{what} not found")


class Library:
    def __init__(self, root: Path):
        self.root = root
        root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._in_tx = False
        self._db = sqlite3.connect(root / "library.db", check_same_thread=False, isolation_level=None)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA journal_mode = WAL")
        self._db.execute("PRAGMA foreign_keys = ON")
        self._db.executescript(_SCHEMA)

    def close(self) -> None:
        self._db.close()

    # --- helpers

    @contextmanager
    def _tx(self) -> Iterator[sqlite3.Connection]:
        """Hold the lock and commit on success. Nested use joins the outer transaction."""
        with self._lock:
            if self._in_tx:
                yield self._db
                return
            self._db.execute("BEGIN IMMEDIATE")
            self._in_tx = True
            try:
                yield self._db
                self._db.execute("COMMIT")
            except BaseException:
                # Also after a failed COMMIT, which can leave the transaction open
                if self._db.in_transaction:
                    self._db.execute("ROLLBACK")
                raise
            finally:
                self._in_tx = False

    def _one(self, sql: str, *args: Any) -> Optional[sqlite3.Row]:
        with self._lock:
            return self._db.execute(sql, args).fetchone()

    def _all(self, sql: str, *args: Any) -> list[sqlite3.Row]:
        with self._lock:
            return self._db.execute(sql, args).fetchall()

    def _batch(self, owner: str, batch_id: str) -> sqlite3.Row:
        row = self._one("SELECT * FROM batches WHERE id = ? AND owner = ?", batch_id, owner)
        if row is None:
            raise not_found("Batch")
        return row

    def _photo(self, owner: str, batch_id: str, photo_id: str) -> sqlite3.Row:
        self._batch(owner, batch_id)
        row = self._one("SELECT * FROM photos WHERE id = ? AND batch_id = ?", photo_id, batch_id)
        if row is None:
            raise not_found("Photo")
        return row

    def _bump(self, batch_id: str) -> int:
        """Record a change to the batch and return its new revision."""
        return self._db.execute(
            "UPDATE batches SET revision = revision + 1, last_activity = ? WHERE id = ? RETURNING revision",
            (time.time(), batch_id),
        ).fetchone()[0]

    def _path(self, batch_id: str, name: str) -> Path:
        return self.root / batch_id / name

    def _put(self, batch_id: str, name: str, data: bytes) -> None:
        path = self._path(batch_id, name)
        path.parent.mkdir(exist_ok=True)
        temp = path.with_name(path.name + ".tmp")
        temp.write_bytes(data)
        os.replace(temp, path)

    def _delete_photo_files(self, batch_id: str, photo_id: str) -> None:
        for path in (self.root / batch_id).glob(f"{photo_id}*"):
            path.unlink(missing_ok=True)

    # --- batches

    def create_batch(self, owner: str, model: str, marketplaces: list[str], look: Optional[dict]) -> str:
        batch_id, now = secrets.token_urlsafe(16), time.time()
        with self._tx() as db:
            db.execute(
                "INSERT INTO batches (id, owner, model, marketplaces, look, created, last_activity)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (batch_id, owner, model, json.dumps(marketplaces), json.dumps(look) if look else None, now, now),
            )
        return batch_id

    def list_batches(self, owner: str) -> list[dict]:
        rows = self._all("SELECT id FROM batches WHERE owner = ? ORDER BY created DESC", owner)
        return [self.batch(owner, r["id"]) for r in rows]

    def batch(self, owner: str, batch_id: str) -> dict:
        with self._lock:
            row = self._batch(owner, batch_id)
            counts = {s: 0 for s in ("waiting", "working", "done", "failed", "cancelled")}
            for r in self._all("SELECT state, COUNT(*) n FROM photos WHERE batch_id = ? GROUP BY state", batch_id):
                counts[r["state"]] = r["n"]
            times = self._all(
                "SELECT seconds FROM photos WHERE batch_id = ? AND seconds IS NOT NULL"
                " ORDER BY finished DESC LIMIT 10", batch_id)
        total = sum(counts.values())
        status = _status(row["mode"], total, counts["waiting"] + counts["working"])
        finished = status in ("done", "cancelled")
        seconds = [t["seconds"] for t in times]
        return {
            "id": batch_id,
            "status": status,
            "created_at": _iso(row["created"]),
            "expires_at": _iso(row["last_activity"] + FINISHED_RETENTION) if finished else None,
            "revision": row["revision"],
            "counts": {**counts, "total": total},
            "seconds_per_photo": round(sum(seconds) / len(seconds), 1) if len(seconds) >= 5 else None,
            "model": row["model"],
            "marketplaces": json.loads(row["marketplaces"]),
            "look": json.loads(row["look"]) if row["look"] else None,
        }

    def batch_with_photos(self, owner: str, batch_id: str, since: Optional[int] = None) -> dict:
        with self._lock:
            batch = self.batch(owner, batch_id)
            full = since is None or since > batch["revision"]
            after = -1 if full else since
            photos = self._all(
                "SELECT * FROM photos WHERE batch_id = ? AND revision > ? ORDER BY position", batch_id, after)
            removed = [] if full else self._all(
                "SELECT photo_id FROM removed_photos WHERE batch_id = ? AND revision > ?", batch_id, after)
        return {
            **batch, "full": full, "photos": [_photo_json(p) for p in photos],
            "removed_ids": [r["photo_id"] for r in removed],
        }

    def update_batch(self, owner: str, batch_id: str, changes: dict) -> None:
        with self._tx() as db:
            self._batch(owner, batch_id)
            if "marketplaces" in changes:
                db.execute("UPDATE batches SET marketplaces = ? WHERE id = ?",
                           (json.dumps(changes["marketplaces"]), batch_id))
            if "look" in changes:
                look = json.dumps(changes["look"]) if changes["look"] else None
                db.execute("UPDATE batches SET look = ? WHERE id = ?", (look, batch_id))
            self._bump(batch_id)

    def set_mode(self, owner: str, batch_id: str, mode: str) -> None:
        with self._tx() as db:
            if self._batch(owner, batch_id)["mode"] == "cancelled" and mode != "cancelled":
                raise ApiError(409, "batch_cancelled", "This batch was cancelled.")
            db.execute("UPDATE batches SET mode = ? WHERE id = ?", (mode, batch_id))
            revision = self._bump(batch_id)
            if mode == "cancelled":
                db.execute("UPDATE photos SET state = 'cancelled', revision = ? WHERE batch_id = ? AND state = 'waiting'",
                           (revision, batch_id))

    def delete_batch(self, owner: str, batch_id: str) -> None:
        with self._tx() as db:
            self._batch(owner, batch_id)
            db.execute("DELETE FROM batches WHERE id = ?", (batch_id,))
        self._delete_folder(self.root / batch_id)

    def _delete_folder(self, folder: Path) -> None:
        try:
            shutil.rmtree(folder)
        except FileNotFoundError:
            pass
        except OSError:  # cleanup_expired tries again, because the batch has no record now
            logger.exception("Could not delete %s", folder.name)

    # --- photos

    def existing_photo(self, owner: str, batch_id: str, client_key: str, upload_bytes: int) -> Optional[dict]:
        self._batch(owner, batch_id)
        row = self._one("SELECT * FROM photos WHERE batch_id = ? AND client_key = ?", batch_id, client_key)
        if row is None:
            return None
        if row["upload_bytes"] != upload_bytes:
            raise ApiError(409, "key_conflict", "A different photo was already sent with this key.")
        return _photo_json(row)

    def check_room(self, owner: str, batch_id: str, incoming: int = 0) -> None:
        with self._lock:
            if self._batch(owner, batch_id)["mode"] == "cancelled":
                raise ApiError(409, "batch_cancelled", "This batch was cancelled.")
            photos = self._one(
                "SELECT COUNT(*) n, COALESCE(SUM(stored_bytes), 0) b FROM photos WHERE batch_id = ?", batch_id)
            exports = self._one("SELECT COALESCE(SUM(stored_bytes), 0) b FROM exports WHERE batch_id = ?", batch_id)
        if photos["n"] >= MAX_PHOTOS:
            raise ApiError(409, "batch_full", f"A batch can hold {MAX_PHOTOS} photos.")
        if photos["b"] + exports["b"] + incoming > MAX_BATCH_BYTES:
            raise ApiError(409, "batch_full", "This batch has reached its storage limit.")
        if shutil.disk_usage(self.root).free - incoming < MIN_FREE_BYTES:
            raise ApiError(507, "storage_full", "The server is out of storage space.")

    def add_photo(self, owner: str, batch_id: str, client_key: str, upload_bytes: int, name: str,
                  relative_path: Optional[str], prepared: Any) -> tuple[dict, bool]:
        """Returns the photo and whether it is new."""
        with self._tx() as db:
            existing = self.existing_photo(owner, batch_id, client_key, upload_bytes)
            if existing:
                return existing, False
            size = len(prepared.data) + len(prepared.thumb)
            self.check_room(owner, batch_id, size)
            photo_id, revision = secrets.token_urlsafe(16), self._bump(batch_id)
            position = self._one("SELECT COALESCE(MAX(position), -1) + 1 p FROM photos WHERE batch_id = ?", batch_id)
            self._put(batch_id, f"{photo_id}{prepared.ext}", prepared.data)
            self._put(batch_id, f"{photo_id}-thumb.webp", prepared.thumb)
            db.execute(
                "INSERT INTO photos (id, batch_id, client_key, upload_bytes, name, relative_path, position, taken_at,"
                " width, height, ext, revision, stored_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (photo_id, batch_id, client_key, upload_bytes, name, relative_path, position["p"], prepared.taken_at,
                 prepared.width, prepared.height, prepared.ext, revision, size),
            )
            return _photo_json(self._photo(owner, batch_id, photo_id)), True

    def remove_photo(self, owner: str, batch_id: str, photo_id: str) -> None:
        with self._tx() as db:
            self._photo(owner, batch_id, photo_id)
            db.execute("DELETE FROM photos WHERE id = ?", (photo_id,))
            db.execute("INSERT INTO removed_photos VALUES (?, ?, ?)", (photo_id, batch_id, self._bump(batch_id)))
            # Finished and half-built ZIPs may contain it. Waiting ones will skip it.
            exports = self._all("SELECT id FROM exports WHERE batch_id = ? AND status != 'waiting'", batch_id)
            db.execute("DELETE FROM exports WHERE batch_id = ? AND status != 'waiting'", (batch_id,))
        self._delete_photo_files(batch_id, photo_id)
        for export in exports:
            self._path(batch_id, f"export-{export['id']}.zip").unlink(missing_ok=True)

    def retry_photo(self, owner: str, batch_id: str, photo_id: str) -> dict:
        with self._tx() as db:
            photo = self._photo(owner, batch_id, photo_id)
            if self._batch(owner, batch_id)["mode"] == "cancelled":
                raise ApiError(409, "batch_cancelled", "This batch was cancelled.")
            if photo["state"] != "failed" or photo["error"] not in RETRYABLE:
                raise ApiError(409, "not_retryable", "Retrying cannot help this photo.")
            db.execute("UPDATE photos SET state = 'waiting', error = NULL, attempts = 0, revision = ? WHERE id = ?",
                       (self._bump(batch_id), photo_id))
            return _photo_json(self._photo(owner, batch_id, photo_id))

    def retry_failed(self, owner: str, batch_id: str) -> None:
        with self._lock:
            self._batch(owner, batch_id)
            failed = self._all("SELECT id, error FROM photos WHERE batch_id = ? AND state = 'failed'", batch_id)
            for photo in failed:
                if photo["error"] in RETRYABLE:
                    self.retry_photo(owner, batch_id, photo["id"])

    def photo_file(self, owner: str, batch_id: str, photo_id: str, kind: str) -> Path:
        photo = self._photo(owner, batch_id, photo_id)
        if kind.startswith("cutout") and photo["cutout"] is None:
            raise not_found("Cutout")
        path = self._path(batch_id, _file_name(photo, kind))
        if not path.exists():
            raise not_found("File")
        return path

    # --- processing: claim a photo, then submit or fail it

    def recover(self) -> None:
        """After a restart, put interrupted work back in the queue."""
        with self._tx() as db:
            for photo in self._all("SELECT * FROM photos WHERE state = 'working'"):
                self._retry_or_fail(photo, "processing_failed")
            db.execute("UPDATE exports SET status = 'waiting', done = 0 WHERE status = 'working'")

    def claim(self) -> Optional[Job]:
        """Take the next photo, giving batches turns so a small one never waits for a big one."""
        with self._tx() as db:
            batch = self._one(
                "SELECT * FROM batches b WHERE mode = 'active' AND EXISTS"
                " (SELECT 1 FROM photos WHERE batch_id = b.id AND state = 'waiting')"
                " ORDER BY last_claim, created LIMIT 1")
            if batch is None:
                return None
            photo = self._one("SELECT * FROM photos WHERE batch_id = ? AND state = 'waiting'"
                              " ORDER BY attempts, position LIMIT 1", batch["id"])
            assert photo is not None
            db.execute("UPDATE batches SET last_claim = ? WHERE id = ?", (time.time(), batch["id"]))
            db.execute("UPDATE photos SET state = 'working', attempts = attempts + 1, revision = ? WHERE id = ?",
                       (self._bump(batch["id"]), photo["id"]))
            return Job(photo["id"], batch["id"], batch["model"], self._path(batch["id"], _file_name(photo, "original")))

    def submit(self, job: Job, cutout: bytes, thumb: bytes, seconds: float) -> None:
        with self._tx() as db:
            photo = self._one("SELECT * FROM photos WHERE id = ? AND state = 'working'", job.photo_id)
            if photo is None:
                return  # removed while it was being processed
            number = (photo["cutout"] or 0) + 1
            self._put(job.batch_id, f"{job.photo_id}-cutout-{number}.png", cutout)
            self._put(job.batch_id, f"{job.photo_id}-cutout-{number}-thumb.webp", thumb)
            db.execute(
                "UPDATE photos SET state = 'done', error = NULL, cutout = ?, seconds = ?, finished = ?,"
                " stored_bytes = stored_bytes + ?, revision = ? WHERE id = ?",
                (number, seconds, time.time(), len(cutout) + len(thumb), self._bump(job.batch_id), job.photo_id))

    def fail(self, job: Job, error: str) -> None:
        with self._tx():
            photo = self._one("SELECT * FROM photos WHERE id = ? AND state = 'working'", job.photo_id)
            if photo is not None:
                self._retry_or_fail(photo, error)

    def _retry_or_fail(self, photo: sqlite3.Row, error: str) -> None:
        mode = self._one("SELECT mode FROM batches WHERE id = ?", photo["batch_id"])["mode"]  # type: ignore[index]
        if error in RETRYABLE and photo["attempts"] < MAX_ATTEMPTS:
            state, stored_error = ("cancelled" if mode == "cancelled" else "waiting"), None
        else:
            state, stored_error = "failed", error
        self._db.execute("UPDATE photos SET state = ?, error = ?, revision = ? WHERE id = ?",
                         (state, stored_error, self._bump(photo["batch_id"]), photo["id"]))

    # --- exports

    def create_export(self, owner: str, batch_id: str, settings: dict) -> dict:
        """The plan is a snapshot: cutout files never change, so later edits cannot mix in."""
        with self._tx() as db:
            batch = self.batch(owner, batch_id)
            files, skipped = [], []
            for p in self._all("SELECT * FROM photos WHERE batch_id = ? ORDER BY position", batch_id):
                if p["state"] == "done":
                    files.append({"photo_id": p["id"], "name": p["name"], "file": _file_name(p, "cutout")})
                else:
                    reason = "failed" if p["state"] == "failed" else "not_processed"
                    skipped.append({"photo_id": p["id"], "reason": reason})
            if not files:
                raise ApiError(409, "nothing_to_export", "No photos are ready yet.")
            self._batch_has_disk()
            export_id = secrets.token_urlsafe(16)
            plan = {**settings, "look": batch["look"], "files": files}
            db.execute("INSERT INTO exports (id, batch_id, plan, skipped, total, created) VALUES (?, ?, ?, ?, ?, ?)",
                       (export_id, batch_id, json.dumps(plan), json.dumps(skipped), len(files), time.time()))
            self._bump(batch_id)
        return self.export(owner, batch_id, export_id)

    def _batch_has_disk(self) -> None:
        if shutil.disk_usage(self.root).free < MIN_FREE_BYTES:
            raise ApiError(507, "storage_full", "The server is out of storage space.")

    def _export(self, owner: str, batch_id: str, export_id: str) -> sqlite3.Row:
        self._batch(owner, batch_id)
        row = self._one("SELECT * FROM exports WHERE id = ? AND batch_id = ?", export_id, batch_id)
        if row is None:
            raise not_found("Export")
        return row

    def export(self, owner: str, batch_id: str, export_id: str) -> dict:
        row = self._export(owner, batch_id, export_id)
        skipped = json.loads(row["skipped"])
        counts = {reason: 0 for reason in ("failed", "not_processed", "left_out")}
        for s in skipped:
            counts[s["reason"]] += 1
        ready = row["status"] == "done"
        url = f"/api/batches/{batch_id}/exports/{export_id}/download"
        return {
            "id": export_id, "status": row["status"], "done": row["done"], "total": row["total"],
            "download_url": url if ready else None, "expires_at": _iso(row["created"] + EXPORT_RETENTION),
            "skipped_counts": counts, "skipped": skipped, "warnings": [],
        }

    def export_file(self, owner: str, batch_id: str, export_id: str) -> Path:
        if self._export(owner, batch_id, export_id)["status"] != "done":
            raise ApiError(409, "not_ready", "The ZIP is not ready.")
        return self._path(batch_id, f"export-{export_id}.zip")

    def claim_export(self) -> Optional[tuple[str, str, dict]]:
        with self._tx() as db:
            row = self._one("SELECT * FROM exports WHERE status = 'waiting' ORDER BY created LIMIT 1")
            if row is None:
                return None
            db.execute("UPDATE exports SET status = 'working' WHERE id = ?", (row["id"],))
            return row["id"], row["batch_id"], json.loads(row["plan"])

    def export_paths(self, batch_id: str, export_id: str) -> tuple[Path, Path]:
        """Folder with the photos, and where to write the finished ZIP."""
        return self.root / batch_id, self._path(batch_id, f"export-{export_id}.zip")

    def export_progress(self, export_id: str, done: int) -> bool:
        """Returns False if the export was deleted."""
        with self._tx() as db:
            return db.execute("UPDATE exports SET done = ? WHERE id = ?", (done, export_id)).rowcount == 1

    def add_skipped(self, export_id: str, photo_id: str) -> None:
        """A photo removed after the snapshot was taken."""
        with self._tx() as db:
            row = self._one("SELECT skipped FROM exports WHERE id = ?", export_id)
            if row is not None:
                skipped = [*json.loads(row["skipped"]), {"photo_id": photo_id, "reason": "left_out"}]
                db.execute("UPDATE exports SET skipped = ?, total = total - 1 WHERE id = ?",
                           (json.dumps(skipped), export_id))

    def finish_export(self, export_id: str, ok: bool, stored_bytes: int = 0) -> bool:
        """Returns False if the export was deleted while it was being built."""
        with self._tx() as db:
            return db.execute("UPDATE exports SET status = ?, stored_bytes = ? WHERE id = ?",
                       ("done" if ok else "failed", stored_bytes, export_id)).rowcount == 1

    # --- expiry

    def cleanup_expired(self) -> None:
        now = time.time()
        for row in self._all("SELECT id, batch_id FROM exports WHERE created < ? AND status != 'working'",
                             now - EXPORT_RETENTION):
            self._path(row["batch_id"], f"export-{row['id']}.zip").unlink(missing_ok=True)
            with self._tx() as db:
                db.execute("DELETE FROM exports WHERE id = ?", (row["id"],))
        for row in self._all("SELECT id, owner, last_activity FROM batches WHERE last_activity < ?",
                             now - FINISHED_RETENTION):
            finished = self.batch(row["owner"], row["id"])["status"] in ("done", "cancelled")
            if finished or row["last_activity"] < now - UNFINISHED_RETENTION:
                self.delete_batch(row["owner"], row["id"])
        with self._lock:  # so no batch can be created during the scan
            known = {r["id"] for r in self._all("SELECT id FROM batches")}
            for folder in self.root.iterdir():
                if folder.is_dir() and folder.name not in known:
                    self._delete_folder(folder)


def _status(mode: str, total: int, unfinished: int) -> str:
    if mode == "cancelled":
        return "cancelled"
    return "done" if total and not unfinished else mode


def _iso(timestamp: float) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(timestamp))


def _file_name(photo: sqlite3.Row, kind: str) -> str:
    base, cutout = photo["id"], f"{photo['id']}-cutout-{photo['cutout']}"
    return {
        "original": f"{base}{photo['ext']}", "thumb": f"{base}-thumb.webp",
        "cutout": f"{cutout}.png", "cutout-thumb": f"{cutout}-thumb.webp",
    }[kind]


def _photo_json(p: sqlite3.Row) -> dict:
    url = f"/api/batches/{p['batch_id']}/photos/{p['id']}"
    error = None
    if p["error"]:
        error = {"code": p["error"], "message": MESSAGES[p["error"]], "retryable": p["error"] in RETRYABLE}
    cutout = p["cutout"]
    return {
        **{k: p[k] for k in ("id", "client_key", "name", "relative_path", "position", "taken_at",
                             "width", "height", "state", "review")},
        "error": error,
        "thumb_url": f"{url}/thumb",
        "original_url": f"{url}/original",
        "cutout_thumb_url": f"{url}/cutout-thumb?v={cutout}" if cutout else None,
        "cutout_url": f"{url}/cutout?v={cutout}" if cutout else None,
        "version_revisions": {"nobg": cutout} if cutout else {},
    }


_library: Optional[Library] = None


def get_library() -> Library:
    global _library
    if _library is None:
        from backend.services.image_store import UPLOAD_DIR

        _library = Library(UPLOAD_DIR / "library")
    return _library
