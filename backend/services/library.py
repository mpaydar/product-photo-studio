"""Photos and batches, stored in SQLite with the images as files next to it.

A single photo is a private batch of one (kind "single"), which the batch worker leaves alone.

This is the only module that reads or writes batch data. Every method called for a user takes
the owner and checks it. Files go through _path/_put only, so they could move to object storage.
"""
import io
import json
import logging
import os
import re
import secrets
import shutil
import sqlite3
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator, Optional, Sequence

from backend.errors import ApiError
from backend.services import boxes, photo_extras, rules
from backend.services.edit_state import MAX_REVISION, EditState, Picture, read_edit_state
from backend.services.render import Sources, check_texts

logger = logging.getLogger(__name__)

MAX_PHOTOS = 300
MAX_SKU = 50  # as on eBay
MAX_BATCH_BYTES = 5 * 1024**3
MIN_FREE_BYTES = 5 * 1024**3
MAX_ATTEMPTS = 2  # one automatic retry
DAY = 24 * 3600
FINISHED_RETENTION = 7 * DAY
UNFINISHED_RETENTION = 30 * DAY
EXPORT_RETENTION = DAY
# 7 days: sellers often list over several days, and a listing draft lives with its photo
SINGLE_RETENTION = float(os.environ.get("STUDIO_RETENTION_HOURS") or 168) * 3600
COLLAGE_RETENTION = float(os.environ.get("STUDIO_COLLAGE_RETENTION_DAYS") or 30) * 86400
UNDO_DELETE_SECONDS = 30  # the app shows Undo for 10 s; the rest is for a slow connection or a late tap
# A photo in use by work that holds no database state while it runs (an edit being made, a tap preparation, an upload
# not yet finished): not moved to another item meanwhile. Released when the work ends; these are only a safety net
HOLD_SECONDS = 1800
UPLOAD_HOLD_SECONDS = 60
MAX_MOVE = 100  # photos moved to another item at once
_SHOWN = "NOT EXISTS (SELECT 1 FROM deleting WHERE deleting.batch_id = b.id)"
# One photo of an item can be deleted with undo, the item staying (deleting_photos)
_PHOTO_SHOWN = "NOT EXISTS (SELECT 1 FROM deleting_photos dp WHERE dp.photo_id = p.id)"
SHOT_ID = re.compile(r"[a-z][a-z0-9_]{0,31}\.[a-z0-9][a-z0-9-]{0,47}")  # shot-lists: "laptop.underside-label"
# A photo a saved collage uses is kept as long as the collage is: until this after the collage's last use
_HELD = ("SELECT MAX(cb.last_activity) FROM collage_files cf JOIN photos hp ON hp.id = cf.image_id"
         " JOIN batches cb ON cb.id = cf.collage_id WHERE hp.batch_id = {batch} AND cf.unused_since IS NULL")
SCHEMA_VERSION = 9

# Edits of the product itself are all kept, up to a limit, so the editor can undo.
# Of framed results (cropped, enhanced, composed) only the latest is kept.
PIXEL_EDITS = ("nobg", "inpainted")
CUTOUT_SOURCES = ("model", "tap", "edge_brush", "box")  # what made a cutout version (revision_sources)
REPLACED = "replaced"  # the photo before a retake: a hidden revision whose file describes it, for Undo
REPLACED_KEPT = 24 * 3600
CUTOUT_MODEL = "birefnet-general-lite"  # bg_removal.DEFAULT_MODEL, for a single photo never cut out before
MAX_PIXEL_REVISIONS = 20
EDIT_VERSIONS = {1, 2, 3}  # 2 is 1 plus covers; 3 is 2 plus mosaic covers
MAX_EDIT_BYTES = 2 * 1024**2
RETRYABLE = {"processing_failed", "processing_timeout", "interrupted", "low_memory", "overloaded", "model_unavailable"}  # by the user
AUTO_RETRY = {"processing_failed"}
MESSAGES = {
    "processing_failed": "Processing this photo failed.",
    "processing_timeout": "Processing this photo took too long.",
    "interrupted": "The server restarted while this photo was being processed. Try again.",
    "low_memory": "There was not enough free memory to process this photo.",
    "overloaded": "The server was busy. Try again shortly.",
    "source_unreadable": "The stored photo could not be read. Upload it again.",
    "model_unavailable": "Background removal isn't set up correctly on this computer.",
}

_SCHEMA = """
CREATE TABLE IF NOT EXISTS batches (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'batch', mode TEXT NOT NULL DEFAULT 'active', model TEXT NOT NULL,
    marketplaces TEXT NOT NULL, look TEXT, revision INTEGER NOT NULL DEFAULT 0,
    grouping_revision INTEGER NOT NULL DEFAULT 0, title TEXT, category TEXT, no_wear INTEGER NOT NULL DEFAULT 0,
    item_revision INTEGER NOT NULL DEFAULT 0,
    created REAL NOT NULL, last_activity REAL NOT NULL, last_claim REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS batches_owner ON batches (owner, created);
CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES batches ON DELETE CASCADE,
    client_key TEXT NOT NULL, upload_bytes INTEGER NOT NULL, name TEXT NOT NULL, relative_path TEXT,
    position INTEGER NOT NULL, taken_at TEXT, width INTEGER NOT NULL, height INTEGER NOT NULL,
    ext TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
    review TEXT NOT NULL DEFAULT 'unreviewed', cutout INTEGER, last_number INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL, item_id TEXT, needs_review TEXT, doubt REAL, started REAL,
    stored_bytes INTEGER NOT NULL, seconds REAL, finished REAL, stage TEXT, stage_started REAL,
    guess TEXT DEFAULT 'none', shot_id TEXT, shot_index INTEGER, real_background INTEGER NOT NULL DEFAULT 0,
    UNIQUE (batch_id, client_key)
);
CREATE INDEX IF NOT EXISTS photos_state ON photos (batch_id, state, position);
-- An upload's own id from the app (POST /api/upload client_id): one current photo per owner and id
CREATE TABLE IF NOT EXISTS upload_ids (
    owner TEXT NOT NULL, client_id TEXT NOT NULL, photo_id TEXT NOT NULL REFERENCES photos ON DELETE CASCADE,
    PRIMARY KEY (owner, client_id)
);
CREATE INDEX IF NOT EXISTS upload_ids_photo ON upload_ids (photo_id);
CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES batches ON DELETE CASCADE, position INTEGER NOT NULL, sku TEXT
);
CREATE TABLE IF NOT EXISTS revisions (
    photo_id TEXT NOT NULL REFERENCES photos ON DELETE CASCADE, number INTEGER NOT NULL, name TEXT NOT NULL,
    file TEXT NOT NULL, bytes INTEGER NOT NULL, edge_check TEXT, PRIMARY KEY (photo_id, number)
);
-- How often sellers chose "Check the edges" or "Keep as is": plain counts, nothing about photos or people
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, n INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS edits (
    photo_id TEXT PRIMARY KEY REFERENCES photos ON DELETE CASCADE, revision INTEGER NOT NULL, state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS removed_photos (
    photo_id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES batches ON DELETE CASCADE, revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS collages (
    id TEXT PRIMARY KEY REFERENCES batches ON DELETE CASCADE, revision INTEGER NOT NULL, state TEXT NOT NULL,
    title TEXT, updated REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS collage_files (
    collage_id TEXT NOT NULL REFERENCES batches ON DELETE CASCADE, image_id TEXT NOT NULL, number INTEGER NOT NULL,
    name TEXT NOT NULL, file TEXT NOT NULL, unused_since REAL, PRIMARY KEY (collage_id, image_id, number)
);
CREATE INDEX IF NOT EXISTS collage_files_image ON collage_files (image_id);
-- What made each cutout version: model, tap (Tap to erase) or edge_brush, and the version it was made on. A table
-- of its own, so older code doesn't see it; versions from before it have none (null)
CREATE TABLE IF NOT EXISTS revision_sources (
    photo_id TEXT NOT NULL REFERENCES photos ON DELETE CASCADE, number INTEGER NOT NULL, source TEXT NOT NULL,
    based_on INTEGER, PRIMARY KEY (photo_id, number)
);
-- The box (boxes.py), in tables of their own like revision_sources. item_boxes: the box the next model cutout gets,
-- and the photo it was put on: an older version of the app (after going back) retakes a photo without touching it.
-- cutout_boxes: the box each cutout version was made with (x null: the whole photo, after a box was removed) and
-- root, the version with the whole cutout. A version made without ever having a box has no row
CREATE TABLE IF NOT EXISTS item_boxes (
    photo_id TEXT PRIMARY KEY REFERENCES photos ON DELETE CASCADE, x REAL NOT NULL, y REAL NOT NULL,
    w REAL NOT NULL, h REAL NOT NULL, upload_bytes INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL
);
-- After a retake or its Undo: the version numbers that belong to another original than the one in use, as
-- [[first, last], ...], with the stamp of the one in use as in item_boxes
CREATE TABLE IF NOT EXISTS other_versions (
    photo_id TEXT PRIMARY KEY REFERENCES photos ON DELETE CASCADE, ranges TEXT NOT NULL,
    upload_bytes INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cutout_boxes (
    photo_id TEXT NOT NULL REFERENCES photos ON DELETE CASCADE, number INTEGER NOT NULL, root INTEGER NOT NULL,
    x REAL, y REAL, w REAL, h REAL, touches TEXT NOT NULL, cut TEXT NOT NULL,
    left_out INTEGER NOT NULL, empty INTEGER NOT NULL, work INTEGER, failed INTEGER NOT NULL, PRIMARY KEY (photo_id, number)
);
-- The seller's own changes to a cutout with a box (boxes.Work): the changed part's place, pixels and mask, as PNGs.
-- Counted in the photo's stored_bytes. Moving the box doesn't copy them: cutout_boxes.work says whose they are
CREATE TABLE IF NOT EXISTS cutout_work (
    photo_id TEXT NOT NULL REFERENCES photos ON DELETE CASCADE, number INTEGER NOT NULL, x INTEGER NOT NULL,
    y INTEGER NOT NULL, pixels BLOB NOT NULL, mask BLOB NOT NULL, PRIMARY KEY (photo_id, number)
);
-- What the iPhone app sent with the photo in use (photo_extras.py): kind depth, the file in the photo's folder,
-- counted in its stored_bytes, and the photo's stamp as in item_boxes
CREATE TABLE IF NOT EXISTS photo_extras (
    photo_id TEXT NOT NULL REFERENCES photos ON DELETE CASCADE, kind TEXT NOT NULL, file TEXT NOT NULL,
    bytes INTEGER NOT NULL, info TEXT NOT NULL, upload_bytes INTEGER NOT NULL, width INTEGER NOT NULL,
    height INTEGER NOT NULL, PRIMARY KEY (photo_id, kind)
);
-- Deleted, with a few seconds to undo: hidden everywhere, deleted for good after `until` or on restart
-- What the text on a photo says (text_read.py): never the text of a covered line, only boxes, kinds and keyed hashes.
-- source stamps the original it was read from (size and time), so a retake reads again.
CREATE TABLE IF NOT EXISTS text_reads (
    photo_id TEXT PRIMARY KEY REFERENCES photos ON DELETE CASCADE, source TEXT NOT NULL, state TEXT NOT NULL,
    requested REAL, screen INTEGER NOT NULL DEFAULT 0, result TEXT, hashes TEXT, error TEXT, updated REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS deleting (
    batch_id TEXT PRIMARY KEY REFERENCES batches ON DELETE CASCADE, until REAL NOT NULL, collages TEXT
);
CREATE TABLE IF NOT EXISTS deleting_photos (
    photo_id TEXT PRIMARY KEY REFERENCES photos ON DELETE CASCADE, batch_id TEXT NOT NULL, until REAL NOT NULL,
    collages TEXT
);
CREATE TABLE IF NOT EXISTS listings (
    batch_id TEXT NOT NULL REFERENCES batches ON DELETE CASCADE, key TEXT NOT NULL, revision INTEGER NOT NULL,
    state TEXT NOT NULL, updated REAL NOT NULL, PRIMARY KEY (batch_id, key)
);
CREATE TABLE IF NOT EXISTS exports (
    id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES batches ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'waiting', plan TEXT NOT NULL, skipped TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL, stored_bytes INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL
);
-- Files of photos being moved to another item (move_photos), relative to the library folder. Written before the
-- files are renamed, deleted in the transaction that records the move. Rows left by a crash mean the move was not
-- recorded: on start the files go back (_undo_file_moves). A table of its own, so no schema change
CREATE TABLE IF NOT EXISTS file_moves (n INTEGER PRIMARY KEY, source TEXT NOT NULL, target TEXT NOT NULL);
"""

# Changes that bring a database from this version to the next
_UPGRADES = {
    1: """
ALTER TABLE batches ADD COLUMN grouping_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photos ADD COLUMN item_id TEXT;
""",
    2: """
ALTER TABLE photos ADD COLUMN needs_review TEXT;
ALTER TABLE photos ADD COLUMN doubt REAL;
""",
    3: """
ALTER TABLE photos ADD COLUMN started REAL;
""",
    4: "",  # collages: new tables only
    5: """
ALTER TABLE photos ADD COLUMN stage TEXT;
ALTER TABLE photos ADD COLUMN stage_started REAL;
ALTER TABLE photos ADD COLUMN guess TEXT DEFAULT 'none';
""",  # and the listings table
    # No table changes: thumbnails and previews of wide-gamut photos are remade (batch_work.repair_colours)
    6: "SELECT 1;",
    7: """
ALTER TABLE revisions ADD COLUMN edge_check TEXT;
""",  # and the counters table
    # Items: a single photo's own batch is its item, which may now hold more photos. The listing was the photo's
    # (key = its id) and is now the item's (key "item"). No files move and no ids change.
    8: """
ALTER TABLE batches ADD COLUMN title TEXT;
ALTER TABLE batches ADD COLUMN category TEXT;
ALTER TABLE batches ADD COLUMN no_wear INTEGER NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN item_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photos ADD COLUMN shot_id TEXT;
ALTER TABLE photos ADD COLUMN shot_index INTEGER;
ALTER TABLE photos ADD COLUMN real_background INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS listings (
    batch_id TEXT NOT NULL REFERENCES batches ON DELETE CASCADE, key TEXT NOT NULL, revision INTEGER NOT NULL,
    state TEXT NOT NULL, updated REAL NOT NULL, PRIMARY KEY (batch_id, key)
);
UPDATE OR IGNORE listings SET key = 'item' WHERE key != 'item' AND batch_id IN (SELECT id FROM batches WHERE kind = 'single');
""",  # and the deleting_photos table
}

_PHOTOS = ("SELECT *, COALESCE((SELECT edits.revision FROM edits WHERE photo_id = photos.id), 0) AS edit_revision,"
           " (SELECT edge_check FROM revisions r WHERE r.photo_id = photos.id AND r.number = photos.cutout) AS edge_check"
           " FROM photos")


CLIENT_ID = re.compile(r"[A-Za-z0-9-]{1,64}")  # the app sends 128 random bits as hex


class LibraryClosed(RuntimeError):
    """The library was closed (shutdown): work still running stops here instead of using a closed connection."""


class AlreadyUploaded(Exception):
    """This client_id's photo is here already: its id, nothing new was made."""

    def __init__(self, photo_id: str):
        self.photo_id = photo_id


@dataclass
class Review:
    """How doubtful a cutout is: reasons, and a score from 0 to 1 for sorting. A hint only."""
    codes: list[str]
    doubt: float


@dataclass
class Job:
    """One photo for a model to process. Finish it with submit() or fail()."""
    photo_id: str
    batch_id: str
    model: str
    source: Path


def copy_file(source: Path, target: Path) -> None:
    """A hard link where possible: instant, and no extra space while the original exists."""
    target.parent.mkdir(exist_ok=True)
    temp = target.with_name(f"{target.name}.{secrets.token_hex(4)}.tmp")  # its own: two saves may copy at once
    try:
        try:
            os.link(source, temp)
        except OSError:
            shutil.copyfile(source, temp)
        os.replace(temp, target)
    finally:
        temp.unlink(missing_ok=True)


def not_found(what: str) -> ApiError:
    return ApiError(404, "not_found", f"{what} not found")


class Library:
    def __init__(self, root: Path):
        self.root = root
        root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._in_tx = False
        self._closed = False
        self.waiting_reason: Optional[str] = None  # why the worker is holding back, if it is
        self.short_of_memory: set[str] = set()  # single photos waiting for it
        self.text_cancelled: set[str] = set()  # photos whose running text read the seller cancelled
        self._holds: dict[str, tuple[str, float]] = {}  # token: (photo id, until), see hold()
        self._db = sqlite3.connect(root / "library.db", check_same_thread=False, isolation_level=None)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA journal_mode = WAL")
        self._db.execute("PRAGMA foreign_keys = ON")
        version = self._db.execute("PRAGMA user_version").fetchone()[0]
        self.made_before_colours = 0 < version < 7  # its small copies of P3 photos have the wrong colours
        if self._db.execute("SELECT 1 FROM sqlite_master").fetchone():
            while version in _UPGRADES:
                self._db.executescript(f"BEGIN; {_UPGRADES[version]} PRAGMA user_version = {version + 1}; COMMIT;")
                version += 1
            if version != SCHEMA_VERSION:
                raise RuntimeError(f"{root / 'library.db'} was made by another version of this app")
        self._db.executescript(_SCHEMA)
        self._complete_box_tables()
        self._db.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
        self._undo_file_moves()

    def _complete_box_tables(self) -> None:
        """A trial of the box before its release made these tables with fewer columns, under the same schema number.
        Missing columns are added. A table that still differs is made again if it's empty, and else only reported."""
        wanted = sqlite3.connect(":memory:")
        try:
            wanted.executescript(_SCHEMA)
            for table in ("item_boxes", "other_versions", "cutout_boxes", "cutout_work"):
                columns = {c[1]: c for c in wanted.execute(f"PRAGMA table_info({table})")}
                there = [c["name"] for c in self._db.execute(f"PRAGMA table_info({table})")]
                if there == list(columns):
                    continue
                if self._db.execute(f"SELECT 1 FROM {table}").fetchone() is None:
                    self._db.executescript(f"BEGIN; DROP TABLE {table}; {_SCHEMA} COMMIT;")
                    continue
                if there != list(columns)[:len(there)]:
                    logger.error("%s in library.db has other columns than this version needs: %s. Nothing was changed; "
                                 "boxes may not work", table, ", ".join(there))
                    continue
                with self._tx() as db:
                    for _, name, kind, required, _, _ in list(columns.values())[len(there):]:
                        db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {kind}{' NOT NULL DEFAULT 0' if required else ''}")
                    if table == "item_boxes":  # the photo each box was put on
                        db.execute("UPDATE item_boxes SET (upload_bytes, width, height) ="
                                   " (SELECT upload_bytes, width, height FROM photos WHERE id = photo_id)")
                    if table == "cutout_boxes" and "work" not in there:  # each version had its own copy then
                        db.execute("UPDATE cutout_boxes SET work = number WHERE EXISTS (SELECT 1 FROM cutout_work w"
                                   " WHERE w.photo_id = cutout_boxes.photo_id AND w.number = cutout_boxes.number)")
        finally:
            wanted.close()

    def close(self) -> None:
        """Waits for a transaction or query in progress (the lock), then closes. Later use raises LibraryClosed:
        closing the connection under a running query would crash the process (SQLite is used from threads)."""
        with self._lock:
            self._closed = True
            self._db.close()

    def _open(self) -> sqlite3.Connection:
        if self._closed:
            raise LibraryClosed("The library is closed.")
        return self._db

    # --- helpers

    @contextmanager
    def _tx(self) -> Iterator[sqlite3.Connection]:
        """Hold the lock and commit on success. Nested use joins the outer transaction."""
        with self._lock:
            if self._in_tx:
                yield self._db
                return
            self._open().execute("BEGIN IMMEDIATE")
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
            return self._open().execute(sql, args).fetchone()

    def _all(self, sql: str, *args: Any) -> list[sqlite3.Row]:
        with self._lock:
            return self._open().execute(sql, args).fetchall()

    def _batch(self, owner: str, batch_id: str) -> sqlite3.Row:
        row = self._one("SELECT * FROM batches WHERE id = ? AND owner = ? AND kind = 'batch'", batch_id, owner)
        if row is None:
            raise not_found("Batch")
        return row

    def _photo(self, owner: str, batch_id: str, photo_id: str) -> sqlite3.Row:
        self._batch(owner, batch_id)
        row = self._one(_PHOTOS + " WHERE id = ? AND batch_id = ?", photo_id, batch_id)
        if row is None:
            raise not_found("Photo")
        return row

    def _bump(self, batch_id: str, seller: bool = False) -> int:
        """Record a change to the batch and return its new revision. seller: a change an item's base_revision is
        about (its photos, order, fields); the worker's stages move only the batch revision (lists, ETags)."""
        return self._db.execute(
            "UPDATE batches SET revision = revision + 1, item_revision = item_revision + ?, last_activity = ?"
            " WHERE id = ? RETURNING revision", (int(seller), time.time(), batch_id),
        ).fetchone()[0]

    def _path(self, batch_id: str, name: str) -> Path:
        return self.root / batch_id / name

    def _put(self, batch_id: str, name: str, data: bytes) -> None:
        path = self._path(batch_id, name)
        path.parent.mkdir(exist_ok=True)
        temp = path.with_name(f"{path.name}.{secrets.token_hex(4)}.tmp")
        try:
            temp.write_bytes(data)
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)

    def _discard(self, batch_id: str, *names: str) -> None:
        """Remove files that did not get a record, and the folder if its batch is gone."""
        for name in names:
            self._path(batch_id, name).unlink(missing_ok=True)
        if self._one("SELECT 1 FROM batches WHERE id = ?", batch_id) is None:
            try:
                self._path(batch_id, "").rmdir()
            except OSError:
                pass

    def _delete_photo_files(self, batch_id: str, photo_id: str) -> None:
        for path in (self.root / batch_id).glob(f"{photo_id}*"):
            path.unlink(missing_ok=True)

    # --- holds: work on a photo that keeps no state in the database while it runs

    def hold(self, photo_id: str, seconds: float = HOLD_SECONDS, token: Optional[str] = None) -> str:
        """The photo is in use (its files are read or written): it is not moved to another item until release_hold().
        Waits for a move in progress (the lock), so paths looked up after this stay right."""
        token = token or secrets.token_hex(8)
        with self._lock:
            self._holds[token] = (photo_id, time.time() + seconds)
        return token

    def release_hold(self, token: str) -> None:
        with self._lock:
            self._holds.pop(token, None)

    def _held(self, photo_ids: set[str]) -> bool:
        now = time.time()
        for token, (photo_id, until) in list(self._holds.items()):
            if until < now:
                self._holds.pop(token, None)
            elif photo_id in photo_ids:
                return True
        return False

    # --- moving a photo's files to another item's folder, safe against a crash

    def _photo_files(self, batch_id: str, photo: sqlite3.Row) -> list[Path]:
        """Every file of a photo in its folder: all are named after it (original, thumbnail, cutouts and other
        revisions with their thumbnails, previews, a retake's kept files and note). The records are checked too."""
        photo_id, folder = photo["id"], self.root / batch_id
        found = {p for p in folder.glob(f"{photo_id}*") if p.name[len(photo_id):len(photo_id) + 1] in ("-", ".")}
        names = [self._file_name(photo, "original"), self._file_name(photo, "thumb")]
        for row in self._all("SELECT file, name FROM revisions WHERE photo_id = ?", photo_id):
            names += [row["file"], _thumb_name(row["file"])]
            if row["name"] == REPLACED:
                try:
                    names += list(json.loads((folder / row["file"]).read_text()).get("files", {}).values())
                except (OSError, ValueError):
                    pass
        for name in names:
            for path in (folder / name, preview_path(folder / name), medium_path(folder / name)):
                if path.is_file():
                    found.add(path)
        return sorted(found)

    def _move_files(self, moves: list[tuple[sqlite3.Row, str]]) -> list[tuple[Path, Path]]:
        """Rename each photo's files into its new folder: (photo row, new batch id). Called holding the lock; the
        caller records the move and deletes the file_moves rows in one transaction, or calls _put_back. Nothing is
        ever overwritten: a file already there refuses the whole move (409 conflict) before anything is renamed."""
        pairs = [(path, self.root / target / path.name) for photo, target in moves
                 for path in self._photo_files(photo["batch_id"], photo)]
        targets = [t for _, t in pairs]
        if len(set(targets)) != len(targets) or any(os.path.lexists(t) for t in targets):
            raise ApiError(409, "conflict", "A file of these photos is in the way. Nothing was moved.")
        with self._tx() as db:  # the journal, saved before any file moves
            db.execute("DELETE FROM file_moves")
            db.executemany("INSERT INTO file_moves (source, target) VALUES (?, ?)",
                           [(str(s.relative_to(self.root)), str(t.relative_to(self.root))) for s, t in pairs])
        done: list[tuple[Path, Path]] = []
        try:
            for source, target in pairs:
                target.parent.mkdir(exist_ok=True)
                os.rename(source, target)
                done.append((source, target))
            for folder in {p.parent for pair in pairs for p in pair}:
                _sync_folder(folder)  # the renames are on disk before the move is recorded
        except BaseException:
            self._put_back(done)
            raise
        return done

    def _put_back(self, done: list[tuple[Path, Path]]) -> None:
        """Undo renames of a move that was not recorded, then forget its journal. If a file can't go back, the
        journal stays and the next start tries again."""
        for source, target in reversed(done):
            os.rename(target, source)
        with self._tx() as db:
            db.execute("DELETE FROM file_moves")

    def _undo_file_moves(self) -> None:
        """On start: a move that crashed before it was recorded. Its files go back where its records say."""
        rows = self._all("SELECT * FROM file_moves ORDER BY n DESC")
        for row in rows:
            source, target = self.root / row["source"], self.root / row["target"]
            if os.path.lexists(target) and not os.path.lexists(source):
                source.parent.mkdir(exist_ok=True)
                os.rename(target, source)
            elif os.path.lexists(target):
                logger.warning("After an interrupted move, %s is in both folders; both are kept", source.name)
        if rows:
            logger.info("Put back the files of an interrupted move (%d)", len(rows))
            with self._tx() as db:
                db.execute("DELETE FROM file_moves")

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
        rows = self._all("SELECT id FROM batches WHERE owner = ? AND kind = 'batch' ORDER BY created DESC", owner)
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
            "expires_at": _iso(max(row["last_activity"] + FINISHED_RETENTION, self.held_until(batch_id)))
            if finished else None,
            "revision": row["revision"],
            "grouping_revision": row["grouping_revision"],
            "counts": {**counts, "total": total},
            "waiting_reason": self.waiting_reason if status == "active" and counts["waiting"] else None,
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
                _PHOTOS + " WHERE batch_id = ? AND revision > ? ORDER BY position", batch_id, after)
            items = self.items(batch_id)
            removed = [] if full else self._all(
                "SELECT photo_id FROM removed_photos WHERE batch_id = ? AND revision > ?", batch_id, after)
            ahead = self._batch_queue(batch_id) if photos else {}
            sources = self._batch_cutout_sources(batch_id) if photos else {}
        return {
            **batch, "items": items, "full": full,
            "photos": [{**_photo_json(p, ahead.get(p["id"]), batch["status"] == "active"),
                        "cutout_sources": sources.get(p["id"], {}), **self._box_info(p),
                        **self._extras_info(p)} for p in photos],
            "removed_ids": [r["photo_id"] for r in removed],
        }

    def _photo_out(self, row: sqlite3.Row) -> dict:
        """One batch photo in API responses, with its place in the queue."""
        active = self._one("SELECT mode FROM batches WHERE id = ?", row["batch_id"])["mode"] == "active"
        return {**_photo_json(row, self._batch_queue(row["batch_id"]).get(row["id"]), active),
                "cutout_sources": self.cutout_sources(row["id"]), **self._box_info(row), **self._extras_info(row)}

    def _batch_queue(self, batch_id: str) -> dict[str, int]:
        """How many photos the worker takes before each waiting photo of this batch: those running, single
        photos (they go first), then batches in turns, one photo each."""
        working = self._one("SELECT COUNT(*) n FROM photos WHERE state = 'working'")["n"]
        singles = self._one("SELECT COUNT(*) n FROM photos p JOIN batches b ON b.id = p.batch_id"
                            " WHERE p.state = 'waiting' AND b.kind = 'single' AND b.mode = 'active'")["n"]
        turns = self._all("SELECT b.id, COUNT(*) n FROM batches b JOIN photos p ON p.batch_id = b.id"
                          " WHERE b.mode = 'active' AND b.kind != 'single' AND p.state = 'waiting'"
                          " GROUP BY b.id ORDER BY b.last_claim, b.created")
        order = [r["id"] for r in turns]
        if batch_id not in order:
            return {}
        mine = order.index(batch_id)
        waiting = self._all("SELECT id FROM photos WHERE batch_id = ? AND state = 'waiting'"
                            " ORDER BY attempts, position", batch_id)
        ahead = {}
        for rank, photo in enumerate(waiting):
            others = sum(min(r["n"], rank + (1 if i < mine else 0)) for i, r in enumerate(turns) if i != mine)
            ahead[photo["id"]] = working + singles + rank + others
        return ahead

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
        self._batch(owner, batch_id)
        self._delete_batch(batch_id)

    def _delete_batch(self, batch_id: str) -> None:
        # A retake keeps the old photo's copies in collages' folders, named in a note in this folder: they go too
        retaken = self._all("SELECT r.file FROM revisions r JOIN photos p ON p.id = r.photo_id"
                            " WHERE p.batch_id = ? AND r.name = ?", batch_id, REPLACED)
        with self._tx() as db:
            db.execute("DELETE FROM batches WHERE id = ?", (batch_id,))
        self._delete_replaced_files(batch_id, retaken)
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
        row = self._one(_PHOTOS + " WHERE batch_id = ? AND client_key = ?", batch_id, client_key)
        if row is None:
            return None
        if row["upload_bytes"] != upload_bytes:
            raise ApiError(409, "key_conflict", "A different photo was already sent with this key.")
        return self._photo_out(row)

    def items(self, batch_id: str) -> list[dict]:
        """Products in order, each with its photos in order. The first photo is the main one."""
        with self._lock:
            photos = self._all("SELECT id, item_id FROM photos WHERE batch_id = ? AND item_id IS NOT NULL"
                               " ORDER BY position", batch_id)
            rows = self._all("SELECT id, sku FROM items WHERE batch_id = ? ORDER BY position", batch_id)
        return [{"id": r["id"], "sku": r["sku"], "photo_ids": [p["id"] for p in photos if p["item_id"] == r["id"]]}
                for r in rows]

    def set_items(self, owner: str, batch_id: str, grouping_revision: int, items: list[dict]) -> None:
        """Replace the grouping. Photos not listed go to an ungrouped tail, in their current order."""
        listed = [photo_id for item in items for photo_id in item["photo_ids"]]
        if len(set(listed)) != len(listed):
            raise ApiError(422, "invalid_items", "A photo can only be in one item.")
        with self._tx() as db:
            if self._batch(owner, batch_id)["grouping_revision"] != grouping_revision:
                raise ApiError(409, "grouping_conflict", "The items were changed somewhere else. Load them again.")
            photos = {p["id"]: p for p in self._all(
                "SELECT id, item_id, position FROM photos WHERE batch_id = ? ORDER BY position", batch_id)}
            removed = {r["photo_id"] for r in self._all("SELECT photo_id FROM removed_photos WHERE batch_id = ?", batch_id)}
            if any(photo_id not in photos and photo_id not in removed for photo_id in listed):
                raise ApiError(422, "invalid_items", "A photo is not in this batch.")
            known = {r["id"] for r in self._all("SELECT id FROM items WHERE batch_id = ?", batch_id)}
            ids = [item["id"] for item in items if item["id"]]
            if len(set(ids)) != len(ids) or not known.issuperset(ids):
                raise ApiError(422, "invalid_items", "An item is unknown or listed twice.")

            db.execute("DELETE FROM items WHERE batch_id = ?", (batch_id,))
            order: list[tuple[str, Optional[str]]] = []
            for item in items:
                members = [photo_id for photo_id in item["photo_ids"] if photo_id in photos]
                if not members:
                    continue
                item_id = item["id"] or secrets.token_urlsafe(16)
                db.execute("INSERT INTO items VALUES (?, ?, ?, ?)", (item_id, batch_id, len(order), item["sku"]))
                order += [(photo_id, item_id) for photo_id in members]
            db.execute("DELETE FROM listings WHERE batch_id = ? AND key NOT IN (SELECT id FROM items WHERE batch_id = ?)",
                       (batch_id, batch_id))
            grouped = {photo_id for photo_id, _ in order}
            order += [(photo_id, None) for photo_id in photos if photo_id not in grouped]
            revision = self._bump(batch_id)
            for position, (photo_id, item_id) in enumerate(order):
                if (photos[photo_id]["position"], photos[photo_id]["item_id"]) != (position, item_id):
                    db.execute("UPDATE photos SET position = ?, item_id = ?, revision = ? WHERE id = ?",
                               (position, item_id, revision, photo_id))
            db.execute("UPDATE batches SET grouping_revision = grouping_revision + 1 WHERE id = ?", (batch_id,))

    def _zip_names(self, batch: sqlite3.Row, photos: list[sqlite3.Row]) -> dict[str, str]:
        """File names without extension: SKU_01, or 20261221-001_01 (date and item number) without a SKU.

        Numbers follow the order of the photos in the item, also when one of them is left out.
        """
        names = {p["id"]: Path(p["name"].replace("\\", "/")).stem for p in photos}
        day = time.strftime("%Y%m%d", time.localtime(batch["created"]))
        last: dict[str, int] = {}  # items with the same SKU share one count
        for number, item in enumerate(self.items(batch["id"]), 1):
            base = safe_name(item["sku"] or "") or f"{day}-{number:03d}"
            for photo_id in item["photo_ids"]:
                last[base.lower()] = last.get(base.lower(), 0) + 1
                names[photo_id] = f"{base}_{last[base.lower()]:02d}"
        return names

    def check_room(self, owner: str, batch_id: str, incoming: int = 0, replacing: bool = False) -> None:
        with self._lock:
            if self._batch(owner, batch_id)["mode"] == "cancelled":
                raise ApiError(409, "batch_cancelled", "This batch was cancelled.")
            photos = self._one("SELECT COUNT(*) n FROM photos WHERE batch_id = ?", batch_id)
        if photos["n"] - replacing >= MAX_PHOTOS:
            raise ApiError(409, "batch_full", f"A batch can hold {MAX_PHOTOS} photos.")
        if self._used_bytes(batch_id) + incoming > MAX_BATCH_BYTES:
            raise ApiError(409, "batch_full", "This batch has reached its storage limit.")
        self._check_disk(incoming)

    def _used_bytes(self, batch_id: str) -> int:
        row = self._one("SELECT (SELECT COALESCE(SUM(stored_bytes), 0) FROM photos WHERE batch_id = ?)"
                        " + (SELECT COALESCE(SUM(stored_bytes), 0) FROM exports WHERE batch_id = ?) AS bytes",
                        batch_id, batch_id)
        return row["bytes"]

    def add_photo(self, owner: str, batch_id: str, client_key: str, upload_bytes: int, name: str,
                  relative_path: Optional[str], prepared: Any, replaces: Optional[str] = None) -> tuple[dict, bool]:
        """Returns the photo and whether it is new. With `replaces` it takes over that photo's place."""
        with self._tx() as db:
            existing = self.existing_photo(owner, batch_id, client_key, upload_bytes)
            if existing:
                return existing, False
            old = self._photo(owner, batch_id, replaces) if replaces else None
            self.check_room(owner, batch_id, len(prepared.data) + len(prepared.thumb), replacing=old is not None)
            photo_id = self._insert_photo(db, batch_id, client_key, upload_bytes, name, relative_path, prepared)
            if old:
                db.execute("UPDATE photos SET position = ?, item_id = ? WHERE id = ?",
                           (old["position"], old["item_id"], photo_id))
                stale = self._remove_photo(db, batch_id, old["id"])
            photo = self._photo_out(self._photo(owner, batch_id, photo_id))
        if old:
            self._delete_removed(batch_id, old["id"], stale)
        return photo, True

    def _insert_photo(self, db: sqlite3.Connection, batch_id: str, client_key: str, upload_bytes: int, name: str,
                      relative_path: Optional[str], prepared: Any) -> str:
        photo_id, revision = secrets.token_urlsafe(16), self._bump(batch_id, seller=True)
        size = len(prepared.data) + len(prepared.thumb)
        position = self._one("SELECT COALESCE(MAX(position), -1) + 1 p FROM photos WHERE batch_id = ?", batch_id)
        files = {f"{photo_id}{prepared.ext}": prepared.data, f"{photo_id}-thumb.webp": prepared.thumb}
        try:
            for file, data in files.items():
                self._put(batch_id, file, data)
            db.execute(
                "INSERT INTO photos (id, batch_id, client_key, upload_bytes, name, relative_path, position, taken_at,"
                " width, height, ext, revision, stored_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (photo_id, batch_id, client_key, upload_bytes, name, relative_path, position["p"], prepared.taken_at,
                 prepared.width, prepared.height, prepared.ext, revision, size),
            )
        except BaseException:
            self._discard(batch_id, *files)
            raise
        return photo_id

    def remove_photo(self, owner: str, batch_id: str, photo_id: str, collages: Optional[str] = None) -> None:
        with self._tx() as db:
            self._photo(owner, batch_id, photo_id)
            self._check_collages(photo_id, collages)
            stale = self._remove_photo(db, batch_id, photo_id)
        self._delete_removed(batch_id, photo_id, stale)

    def _remove_photo(self, db: sqlite3.Connection, batch_id: str, photo_id: str) -> list[sqlite3.Row]:
        """Returns the exports whose files must go once this is saved, and the photo's retake notes."""
        retaken = self._all("SELECT file FROM revisions WHERE photo_id = ? AND name = ?", photo_id, REPLACED)
        db.execute("DELETE FROM photos WHERE id = ?", (photo_id,))
        db.execute("INSERT INTO removed_photos VALUES (?, ?, ?)", (photo_id, batch_id, self._bump(batch_id)))
        db.execute("DELETE FROM items WHERE batch_id = ? AND id NOT IN"
                   " (SELECT item_id FROM photos WHERE batch_id = ? AND item_id IS NOT NULL)", (batch_id, batch_id))
        db.execute("DELETE FROM listings WHERE batch_id = ? AND key NOT IN (SELECT id FROM items WHERE batch_id = ?)",
                   (batch_id, batch_id))
        # Finished and half-built ZIPs may contain it. Waiting ones will skip it.
        exports = self._all("SELECT id FROM exports WHERE batch_id = ? AND status != 'waiting'", batch_id)
        db.execute("DELETE FROM exports WHERE batch_id = ? AND status != 'waiting'", (batch_id,))
        return [*exports, *({"id": None, "file": r["file"]} for r in retaken)]

    def _delete_removed(self, batch_id: str, photo_id: str, stale: list) -> None:
        self._delete_replaced_files(batch_id, [s for s in stale if s["id"] is None])  # before its folder's notes go
        self._delete_photo_files(batch_id, photo_id)
        for export in stale:
            if export["id"] is not None:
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
            return self._photo_out(self._photo(owner, batch_id, photo_id))

    def retry_failed(self, owner: str, batch_id: str) -> None:
        with self._lock:
            self._batch(owner, batch_id)
            failed = self._all("SELECT id, error FROM photos WHERE batch_id = ? AND state = 'failed'", batch_id)
            for photo in failed:
                if photo["error"] in RETRYABLE:
                    self.retry_photo(owner, batch_id, photo["id"])

    def photo_file(self, owner: str, batch_id: str, photo_id: str, kind: str, revision: Optional[int] = None) -> Path:
        """`revision` is an exact earlier cutout. Without it the current one is used."""
        photo = self._photo(owner, batch_id, photo_id)
        if kind == "cutout" and revision is not None:
            return self._revision_file(photo, revision)
        if kind.startswith("cutout") and photo["cutout"] is None:
            raise not_found("Cutout")
        path = self._path(batch_id, self._file_name(photo, kind))
        if not path.exists():
            raise not_found("File")
        return path

    # --- processing: claim a photo, then submit or fail it

    def recover(self) -> None:
        """After a restart, put interrupted work back in the queue."""
        with self._tx() as db:
            db.execute("UPDATE photos SET guess = 'none' WHERE guess IS NULL")  # a guess is only worth it at once
            for photo in self._all("SELECT p.*, b.kind, b.mode FROM photos p JOIN batches b ON b.id = p.batch_id"
                                   " WHERE p.state = 'working'"):
                if photo["kind"] == "single" and photo["mode"] != "active":  # not queued: the request that would have used the result is gone
                    self._set_state(photo, "failed", "interrupted")
                else:
                    self._retry_or_fail(photo, "processing_failed")
            db.execute("UPDATE exports SET status = 'waiting', done = 0 WHERE status = 'working'")

    def claim(self) -> Optional[Job]:
        """Take the next photo: items' main photos first, in turns, then the rest of the items' photos, then batches
        in turns, so a small one never waits for a big one and an item's 20 shots never hold up the next item."""
        with self._tx() as db:
            main = self._one(
                "SELECT p.id, p.batch_id FROM photos p JOIN batches b ON b.id = p.batch_id"
                f" WHERE b.kind = 'single' AND b.mode = 'active' AND p.state = 'waiting' AND {_SHOWN} AND {_PHOTO_SHOWN}"
                " AND p.position = (SELECT MIN(q.position) FROM photos q WHERE q.batch_id = p.batch_id"
                "  AND NOT EXISTS (SELECT 1 FROM deleting_photos dq WHERE dq.photo_id = q.id))"
                " ORDER BY b.last_claim, b.created LIMIT 1")
            if main is not None:
                batch = self._one("SELECT * FROM batches WHERE id = ?", main["batch_id"])
            else:
                batch = self._one(
                    "SELECT * FROM batches b WHERE mode = 'active' AND EXISTS"
                    " (SELECT 1 FROM photos WHERE batch_id = b.id AND state = 'waiting')"
                    " ORDER BY kind = 'single' DESC, last_claim, created LIMIT 1")
            if batch is None:
                return None
            photo = self._one("SELECT * FROM photos WHERE id = ?", main["id"]) if main else self._one(
                "SELECT * FROM photos WHERE batch_id = ? AND state = 'waiting' ORDER BY attempts, position LIMIT 1",
                batch["id"])
            assert photo is not None
            db.execute("UPDATE batches SET last_claim = ? WHERE id = ?", (time.time(), batch["id"]))
            now = time.time()
            db.execute("UPDATE photos SET state = 'working', attempts = attempts + 1, started = ?, revision = ?,"
                       " stage = 'finding', stage_started = ? WHERE id = ?", (now, self._bump(batch["id"]), now, photo["id"]))
            return Job(photo["id"], batch["id"], batch["model"], self._path(batch["id"], self._file_name(photo, "original")))

    def set_stage(self, photo_id: str, stage: str) -> None:
        """A step of the cutout that is running, for honest progress."""
        with self._tx() as db:
            photo = self._one("SELECT batch_id FROM photos WHERE id = ? AND state = 'working'", photo_id)
            if photo is not None:
                db.execute("UPDATE photos SET stage = ?, stage_started = ?, revision = ? WHERE id = ?",
                           (stage, time.time(), self._bump(photo["batch_id"]), photo_id))

    def set_guess(self, photo_id: str, guess: Optional[dict], pending: bool = False) -> None:
        """What the detector thinks the photo shows: pending, a guess, or none."""
        value = None if pending else json.dumps(guess) if guess else "none"
        with self._tx() as db:
            photo = self._one("SELECT batch_id FROM photos WHERE id = ?", photo_id)
            if photo is not None:
                db.execute("UPDATE photos SET guess = ?, revision = ? WHERE id = ?",
                           (value, self._bump(photo["batch_id"]), photo_id))

    # --- listing drafts: one per single photo, or per item of a batch

    def _listing_place(self, owner: str, image_id: Optional[str], batch_id: Optional[str],
                       item_id: Optional[str], single: Optional[str] = None) -> tuple[str, str]:
        """A photo's listing is its item's (key "item"); a batch item's is keyed by the batch item's id."""
        if image_id is not None:
            return self._image(owner, image_id)["batch_id"], "item"
        if single is not None:
            return self._item(owner, single)["id"], "item"
        self._batch(owner, batch_id)
        if self._one("SELECT 1 FROM items WHERE id = ? AND batch_id = ?", item_id, batch_id) is None:
            raise not_found("Item")
        return batch_id, item_id

    def listing(self, owner: str, image_id: Optional[str] = None, batch_id: Optional[str] = None,
                item_id: Optional[str] = None, single: Optional[str] = None) -> dict:
        from backend.services import listing

        batch, key = self._listing_place(owner, image_id, batch_id, item_id, single)
        row = self._one("SELECT * FROM listings WHERE batch_id = ? AND key = ?", batch, key)
        if row is None:
            return {**listing.empty(), "revision": 0, "updated_at": None, "warnings": []}
        state = {**listing.empty(), **json.loads(row["state"])}
        return {**state, "revision": row["revision"], "updated_at": _iso(row["updated"]),
                "warnings": self._listing_warnings(state, batch, key)}

    def _covered_hashes(self, batch: str, key: str) -> set[str]:
        """The keyed hashes of what was covered on the listing's photos (text_read.py): all of an item's, or a
        batch item's."""
        photos = [r["id"] for r in (self._all("SELECT id FROM photos WHERE batch_id = ?", batch) if key == "item"
                                    else self._all("SELECT id FROM photos WHERE batch_id = ? AND item_id = ?", batch, key))]
        hashes: set[str] = set()
        for photo in photos:
            row = self._one("SELECT hashes FROM text_reads WHERE photo_id = ?", photo)
            if row and row["hashes"]:
                hashes.update(json.loads(row["hashes"]))
        return hashes

    def _listing_warnings(self, state: dict, batch: str, key: str) -> list[dict]:
        from backend.services.listing_guard import check_listing

        return check_listing(state, self._covered_hashes(batch, key), self.text_secret)

    def check_listing_text(self, owner: str, text: str, image_id: Optional[str] = None,
                           batch_id: Optional[str] = None, item_id: Optional[str] = None) -> dict:
        """For text the app builds or copies (Copy listing): the same warnings, by position. Nothing is stored."""
        from backend.services.listing_guard import check_text

        batch, key = self._listing_place(owner, image_id, batch_id, item_id)
        return {"warnings": check_text(text, self._covered_hashes(batch, key),
                                       self.text_secret)}

    def patch_listing(self, owner: str, patch: dict, image_id: Optional[str] = None, batch_id: Optional[str] = None,
                      item_id: Optional[str] = None, single: Optional[str] = None) -> dict:
        from backend.services import listing

        with self._tx() as db:
            batch, key = self._listing_place(owner, image_id, batch_id, item_id, single)
            row = self._one("SELECT * FROM listings WHERE batch_id = ? AND key = ?", batch, key)
            state = listing.merged(json.loads(row["state"]) if row else {}, patch)
            revision, now = (row["revision"] if row else 0) + 1, time.time()
            db.execute("INSERT OR REPLACE INTO listings VALUES (?, ?, ?, ?, ?)",
                       (batch, key, revision, json.dumps(state), now))
        warnings = self._listing_warnings(state, batch, key)
        return {"revision": revision, "listing": {**state, "revision": revision, "updated_at": _iso(now),
                                                  "warnings": warnings}}

    def has_waiting(self) -> bool:
        return self._one("SELECT 1 FROM photos p JOIN batches b ON b.id = p.batch_id"
                         " WHERE p.state = 'waiting' AND b.mode = 'active' LIMIT 1") is not None

    def submit(self, job: Job, cutout: bytes, thumb: bytes, seconds: float, review: Optional[Review] = None) -> None:
        file = _new_file_name(job.photo_id)
        files = {file: cutout, _thumb_name(file): thumb}
        row = self._one("SELECT upload_bytes FROM photos WHERE id = ?", job.photo_id)  # no retake while it's worked on
        box = self._next_box(job.photo_id)
        boxed_file = _new_file_name(job.photo_id)
        saved = moved = False
        try:
            for name, data in files.items():
                self._put(job.batch_id, name, data)
            boxed = self._draw_box(job.batch_id, boxed_file, cutout, box) if box else None
            edges = _edges(job.source, boxed.data if boxed and not boxed.failed else cutout,
                           row["upload_bytes"] if row else None)
            with self._tx() as db:
                photo = self._one("SELECT * FROM photos WHERE id = ? AND state = 'working'", job.photo_id)
                if photo is None:
                    return  # removed while it was being processed
                moved_to = self._next_box(job.photo_id)
                moved = moved_to != box  # the seller moved it while this was drawn
                number, file = self._add_model_cutout(db, job.photo_id, file, len(cutout) + len(thumb), edges, boxed,
                                                      boxed_file, _size(boxed))
                self._share_cutout(db, job.photo_id, number, self._path(job.batch_id, file))
                db.execute(
                    "UPDATE photos SET state = 'done', error = NULL, cutout = ?, seconds = ?, finished = ?,"
                    " revision = ? WHERE id = ?",
                    (number, seconds, time.time(), self._bump(job.batch_id), job.photo_id))
                self._set_review(db, job.photo_id, review)
                dropped = self._superseded(job.photo_id, "nobg")
                self._drop(db, dropped)
            saved = True
            self._delete_revision_files(job.batch_id, dropped)
        finally:
            if not saved:
                self._discard(job.batch_id, *files, boxed_file, _thumb_name(boxed_file))
        if moved:
            self._box_again(job.photo_id, number, moved_to)

    def _set_review(self, db: sqlite3.Connection, photo_id: str, review: Optional[Review]) -> None:
        db.execute("UPDATE photos SET needs_review = ?, doubt = ? WHERE id = ?",
                   (json.dumps(review.codes) if review else None, review.doubt if review else None, photo_id))

    def _add_revision(self, db: sqlite3.Connection, photo_id: str, name: str, file: str, size: int,
                      edges: Optional[str] = None, source: str = "model", based_on: Optional[int] = None) -> int:
        number = db.execute(
            "UPDATE photos SET last_number = last_number + 1, stored_bytes = stored_bytes + ? WHERE id = ?"
            " RETURNING last_number", (size, photo_id)).fetchone()[0]
        db.execute("INSERT INTO revisions (photo_id, number, name, file, bytes, edge_check) VALUES (?, ?, ?, ?, ?, ?)",
                   (photo_id, number, name, file, size, edges))
        if name == "nobg":
            assert source in CUTOUT_SOURCES
            db.execute("INSERT OR REPLACE INTO revision_sources VALUES (?, ?, ?, ?)", (photo_id, number, source, based_on))
        return number

    def _batch_cutout_sources(self, batch_id: str) -> dict[str, dict[str, dict]]:
        """cutout_sources for every photo of a batch, in one query."""
        out: dict[str, dict[str, dict]] = {}
        for r in self._all("SELECT r.photo_id, r.number, s.source, s.based_on FROM revisions r JOIN photos p ON"
                           " p.id = r.photo_id LEFT JOIN revision_sources s ON s.photo_id = r.photo_id AND"
                           " s.number = r.number WHERE p.batch_id = ? AND r.name = 'nobg' ORDER BY r.number", batch_id):
            out.setdefault(r["photo_id"], {})[str(r["number"])] = {"source": r["source"], "based_on": r["based_on"]}
        return out

    def cutout_sources(self, photo_id: str) -> dict[str, dict]:
        """Each kept cutout version: what made it and the version it was made on (both null from before)."""
        rows = self._all("SELECT r.number, s.source, s.based_on FROM revisions r LEFT JOIN revision_sources s"
                         " ON s.photo_id = r.photo_id AND s.number = r.number WHERE r.photo_id = ? AND r.name = 'nobg'"
                         " ORDER BY r.number", photo_id)
        return {str(r["number"]): {"source": r["source"], "based_on": r["based_on"]} for r in rows}

    def release(self, job: Job) -> None:
        """Put a claimed photo back, without counting it as an attempt."""
        with self._tx() as db:
            photo = self._one("SELECT * FROM photos WHERE id = ? AND state = 'working'", job.photo_id)
            if photo is not None:
                db.execute("UPDATE photos SET attempts = attempts - 1 WHERE id = ?", (job.photo_id,))
                self._set_state(photo, self._waiting_state(job.batch_id), None)

    def _waiting_state(self, batch_id: str) -> str:
        batch = self._one("SELECT mode FROM batches WHERE id = ?", batch_id)
        return "cancelled" if batch and batch["mode"] == "cancelled" else "waiting"

    def _set_state(self, photo: sqlite3.Row, state: str, error: Optional[str]) -> None:
        self._db.execute("UPDATE photos SET state = ?, error = ?, revision = ? WHERE id = ?",
                         (state, error, self._bump(photo["batch_id"]), photo["id"]))

    def fail(self, job: Job, error: str) -> None:
        with self._tx():
            photo = self._one("SELECT * FROM photos WHERE id = ? AND state = 'working'", job.photo_id)
            if photo is not None:
                self._retry_or_fail(photo, error)

    def _retry_or_fail(self, photo: sqlite3.Row, error: str) -> None:
        if error in AUTO_RETRY and photo["attempts"] < MAX_ATTEMPTS:
            self._set_state(photo, self._waiting_state(photo["batch_id"]), None)
        else:
            self._set_state(photo, "failed", error)

    def _file_name(self, photo: sqlite3.Row, kind: str) -> str:
        if kind == "original":
            return photo["id"] + photo["ext"]
        if kind == "thumb":
            return f"{photo['id']}-thumb.webp"
        row = self._one("SELECT file FROM revisions WHERE photo_id = ? AND number = ?", photo["id"], photo["cutout"])
        if row is None:
            raise not_found("Cutout")
        return row["file"] if kind == "cutout" else _thumb_name(row["file"])

    # --- saved edits: how the editor turns a photo into the final picture. Stored as received.

    def _edit(self, photo_id: str) -> tuple[int, str]:
        """Revision and state as JSON, or 0 and "null" if nothing was saved."""
        row = self._one("SELECT revision, state FROM edits WHERE photo_id = ?", photo_id)
        return (row["revision"], row["state"]) if row else (0, "null")

    def _editable(self, owner: str, photo_id: str, batch_id: Optional[str]) -> sqlite3.Row:
        return self._photo(owner, batch_id, photo_id) if batch_id else self._image(owner, photo_id)

    def edit(self, owner: str, photo_id: str, batch_id: Optional[str] = None) -> dict:
        self._editable(owner, photo_id, batch_id)
        revision, state = self._edit(photo_id)
        return {"revision": revision, "state": json.loads(state)}

    def save_edit(self, owner: str, photo_id: str, state: Optional[dict], base_revision: int,
                  batch_id: Optional[str] = None) -> int:
        """base_revision is the revision the change was made on, so two open tabs can't undo each other."""
        try:
            text = json.dumps(state, separators=(",", ":"), allow_nan=False)
        except ValueError:
            raise ApiError(422, "invalid_edit", "The edit contains an invalid number.") from None
        if len(text) > MAX_EDIT_BYTES:
            raise ApiError(413, "edit_too_large", "This photo has too many edits to save.")
        version = state.get("version") if state is not None else 1
        if type(version) is not int or version not in EDIT_VERSIONS:
            raise ApiError(422, "unknown_edit_version", "This edit was made with another version of the app.")
        source = state.get("source") if state is not None else None
        if isinstance(source, dict) and any(type(n := source.get(key)) is int and not 0 <= n <= MAX_REVISION
                                            for key in ("cutoutRevision", "originalRevision")):
            raise ApiError(422, "invalid_edit", "The edit names a version that can't exist.")
        with self._tx() as db:
            photo = self._editable(owner, photo_id, batch_id)
            revision, old = self._edit(photo_id)
            if revision != base_revision:
                raise ApiError(409, "edit_conflict", "This photo was changed somewhere else. Load it again.")
            # An app that knows only a lower version drops what the higher one added, such as covers
            if state is not None and version < ((json.loads(old) or {}).get("version") or 1):
                raise ApiError(409, "covers_would_be_lost", "This photo may have covers over private details that "
                               "this version of the app would remove. Update the app first.")
            db.execute("REPLACE INTO edits VALUES (?, ?, ?)", (photo_id, revision + 1, text))
            db.execute("UPDATE photos SET stored_bytes = stored_bytes + ?, revision = ? WHERE id = ?",
                       (len(text) - (len(old) if revision else 0), self._bump(photo["batch_id"]), photo_id))
            return revision + 1

    def edit_sources(self, owner: str, photo_id: str, state: EditState, batch_id: Optional[str] = None) -> Sources:
        """The files an edit is drawn from."""
        photo = self._editable(owner, photo_id, batch_id)
        original = self._revision_file(photo, state.source.originalRevision)
        cut = state.source.removeBackground
        background = None
        if isinstance(state.background, Picture):
            image = self._image(owner, state.background.imageId, ("single", "background"))
            background = self._path(image["batch_id"], self._file_name(image, "original"))
        return Sources(self._revision_file(photo, state.source.cutoutRevision) if cut else original, original, background)

    def _revision_file(self, photo: sqlite3.Row, revision: Optional[int]) -> Path:
        """One exact revision, or the original."""
        if revision is None:
            return self._path(photo["batch_id"], self._file_name(photo, "original"))
        row = self._one("SELECT file FROM revisions WHERE photo_id = ? AND number = ?", photo["id"], revision)
        if row is None and 0 < revision <= photo["last_number"]:
            raise ApiError(404, "revision_expired", "This earlier edit is no longer available.")
        if row is None:
            raise not_found("Version")
        return self._path(photo["batch_id"], row["file"])

    # --- single images, used by the editor

    def uploaded(self, owner: str, client_id: str, upload_bytes: Optional[int] = None) -> Optional[str]:
        """The photo sent with this client_id, if it arrived (and isn't deleted). With upload_bytes, a different
        file sent with the same id is a 409 key_conflict."""
        row = self._one("SELECT p.id, p.upload_bytes FROM upload_ids u JOIN photos p ON p.id = u.photo_id"
                        " JOIN batches b ON b.id = p.batch_id WHERE u.owner = ? AND u.client_id = ? AND b.owner = ?"
                        f" AND b.kind = 'single' AND {_SHOWN} AND {_PHOTO_SHOWN}", owner, client_id, owner)
        if row is None:
            return None
        if upload_bytes is not None and row["upload_bytes"] != upload_bytes:
            raise ApiError(409, "key_conflict", "A different photo was already sent with this client_id.")
        return row["id"]

    def client_id(self, photo_id: str) -> Optional[str]:
        row = self._one("SELECT client_id FROM upload_ids WHERE photo_id = ?", photo_id)
        return row["client_id"] if row else None

    def _keep_client_id(self, db: sqlite3.Connection, owner: str, client_id: Optional[str], photo_id: str) -> None:
        """Called in the transaction that checked uploaded(): a row still there is a deleted photo's (in its undo
        window), which the new photo takes over: it is never brought back by this id."""
        if client_id:
            db.execute("INSERT INTO upload_ids (owner, client_id, photo_id) VALUES (?, ?, ?)"
                       " ON CONFLICT (owner, client_id) DO UPDATE SET photo_id = excluded.photo_id",
                       (owner, client_id, photo_id))

    def add_image(self, owner: str, name: str, upload_bytes: int, prepared: Any, kind: str = "single",
                  item_id: Optional[str] = None, shot: Optional[tuple[str, Optional[int]]] = None,
                  client_id: Optional[str] = None, held: bool = False, box: Optional[boxes.Box] = None,
                  extras: Sequence[photo_extras.Extra] = ()) -> str:
        """kind is "single" for a photo, or "background" for a picture placed behind products.

        With item_id, the photo joins that item (a single photo's batch) at the end; otherwise it is a new item.
        With client_id, a photo already sent with it is not made again: AlreadyUploaded says which it is.
        held: the upload isn't finished (its cutout is queued next): held as "upload:<id>" until released."""
        self._check_disk()
        if shot is not None:
            _check_shot(*shot)
        if item_id is not None:
            with self._tx() as db:
                item = self._item(owner, item_id)
                # In an item only a queued photo waits (the worker takes every waiting photo of an active batch):
                # the others are idle until queued (remove_bg on upload, POST .../cutout, becoming the main photo)
                if item["mode"] != "active":
                    db.execute("UPDATE photos SET state = 'idle' WHERE batch_id = ? AND state = 'waiting'", (item_id,))
                if client_id and (existing := self.uploaded(owner, client_id, upload_bytes)):
                    raise AlreadyUploaded(existing)
                photo_id = self._insert_photo(db, item_id, secrets.token_urlsafe(8), upload_bytes, name, None, prepared)
                self._keep_client_id(db, owner, client_id, photo_id)
                self._set_waiting_box(db, photo_id, box)
                self._add_extras(db, item_id, photo_id, extras)
                db.execute("UPDATE photos SET state = 'idle' WHERE id = ?", (photo_id,))
                if shot is not None:
                    db.execute("UPDATE photos SET shot_id = ?, shot_index = ? WHERE id = ?", (*shot, photo_id))
                if held:
                    self.hold(photo_id, UPLOAD_HOLD_SECONDS, f"upload:{photo_id}")
                return photo_id
        with self._tx() as db:
            if client_id and (existing := self.uploaded(owner, client_id, upload_bytes)):
                raise AlreadyUploaded(existing)
            batch_id = self._new_batch(db, owner, kind)
            photo_id = self._insert_photo(db, batch_id, "", upload_bytes, name, None, prepared)
            self._keep_client_id(db, owner, client_id, photo_id)
            self._set_waiting_box(db, photo_id, box)
            self._add_extras(db, batch_id, photo_id, extras)
            if shot is not None:
                db.execute("UPDATE photos SET shot_id = ?, shot_index = ? WHERE id = ?", (*shot, photo_id))
            if held:
                self.hold(photo_id, UPLOAD_HOLD_SECONDS, f"upload:{photo_id}")
            return photo_id

    # --- what came with a photo (photo_extras.py)

    def _add_extras(self, db: sqlite3.Connection, folder: str, photo_id: str,
                    extras: Sequence[photo_extras.Extra]) -> list[str]:
        """Returns the new files. Each has a name of its own, never used again, so one never stands for another photo's.
        One that can't be written is left out: it never costs the photo."""
        files = []
        for extra in extras:
            name = f"{photo_id}-{secrets.token_hex(4)}-{extra.kind}{photo_extras.KINDS[extra.kind]}"
            try:
                self._put(folder, name, extra.data)
            except OSError:
                logger.exception("Could not save the %s of photo %s", extra.kind, photo_id)
                continue
            files.append(name)
            self._set_extra(db, photo_id, extra.kind, name, len(extra.data), json.dumps(extra.info))
            db.execute("UPDATE photos SET stored_bytes = stored_bytes + ? WHERE id = ?", (len(extra.data), photo_id))
        return files

    def _set_extra(self, db: sqlite3.Connection, photo_id: str, kind: str, file: str, size: int, info: str) -> None:
        db.execute("REPLACE INTO photo_extras SELECT id, ?, ?, ?, ?, upload_bytes, width, height FROM photos WHERE id = ?",
                   (kind, file, size, info, photo_id))

    def _extras(self, photo_id: str) -> list[sqlite3.Row]:
        """Those of the photo in use: not of one that an older version of the app retook."""
        return self._all("SELECT e.kind, e.file, e.bytes, e.info FROM photo_extras e JOIN photos p ON p.id = e.photo_id"
                         " AND (p.upload_bytes, p.width, p.height) = (e.upload_bytes, e.width, e.height)"
                         " WHERE e.photo_id = ? ORDER BY e.kind", photo_id)

    def _extras_info(self, photo: sqlite3.Row) -> dict:
        """In API responses: only that they are there. Per cutout version, whether depth changed its edge; none does yet."""
        kinds = {r["kind"] for r in self._extras(photo["id"])}
        word = "not_used" if "depth" in kinds else "none"
        return {"has_depth": "depth" in kinds,
                "cutout_depth": {str(n): word for n in self._own_cutouts(photo["id"])}}

    def photo_extra(self, photo_id: str, kind: str) -> Optional[tuple[Path, dict]]:
        """For the cutout step: the file and its info, for photo_extras.load."""
        with self._lock:
            for row in self._extras(photo_id):
                if row["kind"] == kind:
                    folder = self._one("SELECT batch_id FROM photos WHERE id = ?", photo_id)["batch_id"]
                    return self._path(folder, row["file"]), json.loads(row["info"])
        return None

    def _new_batch(self, db: sqlite3.Connection, owner: str, kind: str = "single", title: Optional[str] = None,
                   batch_id: Optional[str] = None) -> str:
        """A single photo's own batch (its item), or a background's: as a new upload makes it (also move_photos)."""
        batch_id, now = batch_id or secrets.token_urlsafe(16), time.time()
        db.execute("INSERT INTO batches (id, owner, kind, mode, model, marketplaces, created, last_activity, title)"
                   " VALUES (?, ?, ?, 'manual', '', '[]', ?, ?, ?)", (batch_id, owner, kind, now, now, title))
        return batch_id

    def _image(self, owner: str, image_id: str, kinds: tuple[str, ...] = ("single",), used: bool = True) -> sqlite3.Row:
        row = self._one(
            "SELECT p.*, b.kind, b.mode, b.last_claim, b.last_activity, b.created FROM photos p"
            f" JOIN batches b ON b.id = p.batch_id WHERE p.id = ? AND b.owner = ? AND {_SHOWN} AND {_PHOTO_SHOWN}",
            image_id, owner)
        if row is None or row["kind"] not in kinds:
            raise not_found("Image")
        if used and row["last_activity"] < time.time() - 60:  # using an image keeps it
            with self._tx() as db:
                db.execute("UPDATE batches SET last_activity = ? WHERE id = ?", (time.time(), row["batch_id"]))
        return row

    def image_path(self, owner: str, image_id: str, version: Optional[str] = None,
                   revision: Optional[int] = None) -> Path:
        """The original, the latest revision of a version, or one exact revision."""
        image = self._image(owner, image_id, ("single", "background"))
        if revision is not None or not version:
            return self._revision_file(image, revision)
        row = self._one("SELECT file FROM revisions WHERE photo_id = ? AND name = ? ORDER BY number DESC LIMIT 1",
                        image_id, version)
        if row is None:
            raise not_found("Version")
        return self._path(image["batch_id"], row["file"])

    def save_revision(self, owner: str, image_id: str, name: str, data: bytes, batch: Optional[str] = None,
                      thumb: Optional[bytes] = None, review: Optional[Review] = None, source: str = "model",
                      based_on: Optional[int] = None, boxed: Optional[boxes.Boxed] = None,
                      removed: Any = None, newest: Optional[int] = None) -> int:
        """For a photo in a batch, a new cutout needs a thumbnail and becomes the photo's current one.

        boxed: the box it was made with. A tap or the edge brush keeps the box of the version it was made on, and a
        new model cutout gets the photo's box: then the number returned is the boxed version's. removed: the whole
        area a tap took away (a mask), also where the box hides it. newest: newest_cutout() when the work on this
        version began, so that neither it nor a box moved in the meantime is lost."""
        assert batch is None or (name == "nobg" and thumb is not None)
        photo = self._editable(owner, image_id, batch)
        batch_id, file = photo["batch_id"], _new_file_name(image_id)
        files = {file: data, **({_thumb_name(file): thumb} if thumb else {})}
        if name == "nobg" and boxed is None and based_on is not None and (row := self._box_row(image_id, based_on)):
            root = self._whole_cutout(photo, based_on)
            boxed = boxes.after_change(root, self._revision_file(photo, root), self._revision_file(photo, based_on), data, _applied(row),
                                       json.loads(row["cut"]), bool(row["left_out"]), self._work(photo, based_on),
                                       source == "tap", removed)
            if row["failed"]:  # still without the box they wanted
                boxed.box, boxed.failed = _box_of(row), True
        size = sum(len(content) for content in files.values())
        box = self._next_box(image_id) if name == "nobg" and source == "model" else None
        model_box: Optional[boxes.Boxed] = None
        boxed_file, moved, moved_to = _new_file_name(image_id), False, box
        try:
            self._check_disk(size)
            for file_name, content in files.items():
                self._put(batch_id, file_name, content)
            model_box = self._draw_box(batch_id, boxed_file, data, box) if box else None
            edges = None
            if name == "nobg":
                anew = source in ("model", "box")  # a moved box may choose another item
                first = None if anew else self._contact_of(photo)
                edges = _edges(self._path(batch_id, self._file_name(photo, "original")),
                               model_box.data if model_box and not model_box.failed else data, photo["upload_bytes"],
                               NOT_MEASURED if not anew and first is None else first)
            with self._tx() as db:
                photo = self._editable(owner, image_id, batch)  # it may have been deleted in the meantime
                if batch and photo["state"] != "done":
                    raise ApiError(409, "not_ready", "This photo has not been processed yet.")
                if source == "box" and newest is not None and self.newest_cutout(image_id) > newest:
                    raise _cutout_changed()
                if name == "nobg" and source == "model":  # while this was drawn
                    moved_to = self._next_box(image_id)
                    moved = moved_to != box
                try:
                    dropped = self._make_room(batch_id, image_id, size + _size(model_box))
                except ApiError:
                    if not _size(model_box):
                        raise
                    dropped = self._make_room(batch_id, image_id, size)  # the cutout fits, a second one doesn't
                    model_box = boxes.Boxed(box, 0, failed=True)
                    edges = None  # they were checked on the boxed one, which nobody sees
                self._drop(db, dropped, boxed.work_of if boxed else None)
                if model_box:
                    number, file = self._add_model_cutout(db, image_id, file, size, edges, model_box, boxed_file,
                                                          _size(model_box))
                else:
                    number = self._add_revision(db, image_id, name, file, size, edges, source, based_on)
                if boxed:
                    self._keep_box(db, image_id, number, boxed)
                if name == "nobg":
                    self._share_cutout(db, image_id, number, self._path(batch_id, file))
                revision = self._bump(batch_id)
                if batch:
                    db.execute("UPDATE photos SET cutout = ?, revision = ? WHERE id = ?", (number, revision, image_id))
                if name == "nobg":
                    self._set_review(db, image_id, review)
                superseded = self._superseded(image_id, name)
                self._drop(db, superseded)
        except BaseException:
            self._discard(batch_id, *files, boxed_file, _thumb_name(boxed_file))
            raise
        self._delete_revision_files(batch_id, dropped + superseded)
        if model_box and model_box.failed:
            self._discard(batch_id, boxed_file, _thumb_name(boxed_file))
        if moved:
            return self._box_again(image_id, number, moved_to)
        if source in ("tap", "edge_brush") and newest is not None and (later := self._moved_after(image_id, newest)):
            row = self._box_row(image_id, later)  # moved while this was being worked out: both count
            return self._box_again(image_id, number, _box_of(row) if row else None)
        return number

    def _draw_box(self, folder: str, file: str, cutout: bytes, box: boxes.Box) -> boxes.Boxed:
        """A new model cutout with its box, written to file (its root is set when it is recorded). A box that fails, or
        has no room on the disk, never costs the cutout."""
        try:
            boxed = boxes.draw(0, cutout, box)
            self._check_disk(_size(boxed))
            self._put(folder, file, boxed.data)
            self._put(folder, _thumb_name(file), boxed.thumb)
            return boxed
        except Exception:
            logger.exception("The box could not be put on a new cutout")
            self._discard(folder, file, _thumb_name(file))
            return boxes.Boxed(box, 0, failed=True)

    def _moved_after(self, photo_id: str, newest: int) -> Optional[int]:
        """The last version a moved box made after version `newest`."""
        moved = {r["number"] for r in self._all("SELECT number FROM revision_sources WHERE photo_id = ? AND source = 'box'"
                                                " AND number > ?", photo_id, newest)}
        return max(moved.intersection(self._own_cutouts(photo_id)), default=None)

    def check_box_choice(self, photo_id: str, revision: int, newest: Optional[int], edit: int) -> None:
        """For an area chosen on `revision` when `newest` and `edit` were the latest. If the box moved since, and an
        edit saved since is on `revision`, that was probably an Undo: which box is meant isn't clear, so 409."""
        if newest is None or self._moved_after(photo_id, newest) is None:
            return
        now, text = self._edit(photo_id)
        source = (json.loads(text) or {}).get("source")
        if now != edit and isinstance(source, dict) and source.get("cutoutRevision") == revision:
            raise _cutout_changed()

    def newest_cutout(self, photo_id: str) -> int:
        return max(self._own_cutouts(photo_id), default=0)

    def _own_cutouts(self, photo_id: str) -> list[int]:
        """The cutouts of the original in use, oldest first: not those from before a retake, or of an undone one."""
        others, retaken = self._other_versions(photo_id), self._retaken_at(photo_id)
        return [r["number"] for r in self._all("SELECT number FROM revisions WHERE photo_id = ? AND name = 'nobg'"
                                               " AND number > ? ORDER BY number", photo_id, retaken)
                if not any(first <= r["number"] <= last for first, last in others)]

    def _other_versions(self, photo_id: str) -> list[list[int]]:
        row = self._one("SELECT o.ranges FROM other_versions o JOIN photos p ON p.id = o.photo_id AND"
                        " (p.upload_bytes, p.width, p.height) = (o.upload_bytes, o.width, o.height)"
                        " WHERE o.photo_id = ?", photo_id)
        return json.loads(row["ranges"]) if row else []

    def _add_model_cutout(self, db: sqlite3.Connection, photo_id: str, file: str, size: int, edges: Optional[str],
                          boxed: Optional[boxes.Boxed], boxed_file: str, boxed_size: int) -> tuple[int, str]:
        """A new model cutout and, with a box, the boxed one on top. Returns the version shown and its file. The whole
        one is kept for moving the box; it is the one shown if the box couldn't be put on it."""
        shown_whole = boxed is None or boxed.failed
        number = self._add_revision(db, photo_id, "nobg", file, size, edges if shown_whole else None)
        if boxed is None:
            return number, file
        boxed.root = number
        if not shown_whole:
            number = self._add_revision(db, photo_id, "nobg", boxed_file, boxed_size, edges, "box", number)
            file = boxed_file
        self._keep_box(db, photo_id, number, boxed)
        return number, file

    # --- the box: which part of the photo holds the item (boxes.py)

    def _waiting_box(self, photo_id: str) -> Optional[boxes.Box]:
        row = self._one("SELECT i.x, i.y, i.w, i.h FROM item_boxes i JOIN photos p ON p.id = i.photo_id AND"
                        " (p.upload_bytes, p.width, p.height) = (i.upload_bytes, i.width, i.height)"
                        " WHERE i.photo_id = ?", photo_id)
        return boxes.Box(*row) if row else None

    def box_ahead(self) -> bool:
        """A photo waiting for its cutout, or being cut out, has a box: putting it on takes memory of its own."""
        return any(self._next_box(r["photo_id"]) for r in self._all(
            "SELECT p.id photo_id FROM photos p WHERE p.state IN ('waiting', 'working') AND (EXISTS (SELECT 1 FROM"
            " item_boxes i WHERE i.photo_id = p.id) OR EXISTS (SELECT 1 FROM cutout_boxes c WHERE c.photo_id = p.id))"))

    def has_next_box(self, photo_id: str) -> bool:
        return self._next_box(photo_id) is not None

    def _next_box(self, photo_id: str) -> Optional[boxes.Box]:
        """The box a new model cutout gets: of the cutout the seller has now (after an Undo, the older one's), or
        before there is one the box waiting for it."""
        photo = self._one("SELECT * FROM photos WHERE id = ?", photo_id)
        now = self._current_cutout(photo) if photo else None
        if now is None:
            return self._waiting_box(photo_id)
        row = self._box_row(photo_id, now)
        return _box_of(row) if row else None

    def _set_other_versions(self, db: sqlite3.Connection, photo_id: str, ranges: list[list[int]]) -> None:
        db.execute("REPLACE INTO other_versions SELECT id, ?, upload_bytes, width, height FROM photos WHERE id = ?",
                   (json.dumps(ranges), photo_id))

    def _set_waiting_box(self, db: sqlite3.Connection, photo_id: str, box: Optional[boxes.Box]) -> None:
        if box is None:
            db.execute("DELETE FROM item_boxes WHERE photo_id = ?", (photo_id,))
        else:
            db.execute("REPLACE INTO item_boxes SELECT id, ?, ?, ?, ?, upload_bytes, width, height FROM photos"
                       " WHERE id = ?", (*box, photo_id))

    def _box_row(self, photo_id: str, number: int) -> Optional[sqlite3.Row]:
        """The box a version was made with. One without a row of its own that a tap or the edge brush made (an older
        version of the app did, after going back) has the box of the version it was made on: see its `number`."""
        seen: set[int] = set()
        at: Optional[int] = number
        while at is not None and at not in seen:
            seen.add(at)
            row = self._one("SELECT * FROM cutout_boxes WHERE photo_id = ? AND number = ?", photo_id, at)
            if row is not None:
                return row
            made = self._one("SELECT based_on FROM revision_sources WHERE photo_id = ? AND number = ?"
                             " AND source IN ('tap', 'edge_brush')", photo_id, at)
            at = made["based_on"] if made else None
        return None

    def _keep_box(self, db: sqlite3.Connection, photo_id: str, number: int, boxed: boxes.Boxed) -> None:
        db.execute("INSERT INTO cutout_boxes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                   (photo_id, number, boxed.root, *(boxed.box or (None,) * 4), json.dumps(boxed.touches),
                    json.dumps(boxed.cut), boxed.left_out, boxed.empty, boxed.work_of,
                    boxed.failed))
        if boxed.work_of is None and boxed.work is not None and (packed := boxed.work.pack()):
            db.execute("INSERT INTO cutout_work VALUES (?, ?, ?, ?, ?, ?)", (photo_id, number, *packed))
            db.execute("UPDATE cutout_boxes SET work = number WHERE photo_id = ? AND number = ?", (photo_id, number))
            db.execute("UPDATE photos SET stored_bytes = stored_bytes + ? WHERE id = ?",
                       (len(packed[2]) + len(packed[3]), photo_id))

    def _drop_unused_work(self, db: sqlite3.Connection, photo_id: str, keep: Optional[int] = None) -> None:
        """The boxes and the seller's changes that no kept version has any more."""
        if not self._one("SELECT 1 FROM cutout_boxes WHERE photo_id = ?", photo_id):
            return
        rows = [row for r in self._all("SELECT number FROM revisions WHERE photo_id = ? AND name = 'nobg'", photo_id)
                if (row := self._box_row(photo_id, r["number"]))]
        used, kept = {keep, *(row["work"] for row in rows)}, {row["number"] for row in rows}
        for r in self._all("SELECT number FROM cutout_boxes WHERE photo_id = ?", photo_id):
            if r["number"] not in kept:
                db.execute("DELETE FROM cutout_boxes WHERE photo_id = ? AND number = ?", (photo_id, r["number"]))
        for r in self._all("SELECT number, LENGTH(pixels) + LENGTH(mask) size FROM cutout_work WHERE photo_id = ?", photo_id):
            if r["number"] not in used:
                db.execute("DELETE FROM cutout_work WHERE photo_id = ? AND number = ?", (photo_id, r["number"]))
                db.execute("UPDATE photos SET stored_bytes = stored_bytes - ? WHERE id = ?", (r["size"], photo_id))

    def _work(self, photo: sqlite3.Row, number: int) -> Optional[boxes.Work]:
        """The seller's changes in this version, which has a box or had one."""
        row = self._box_row(photo["id"], number)
        assert row is not None
        stored = self._one("SELECT x, y, pixels, mask FROM cutout_work WHERE photo_id = ? AND number = ?",
                           photo["id"], row["work"])
        work = boxes.Work.unpack((photo["width"], photo["height"]), *stored) if stored else None
        root = self._whole_cutout(photo, number)
        if row["number"] == number or root == number:
            return work
        # Made by an older version of the app, which kept no record: what changed since the version that has one
        whole = self._revision_file(photo, root)
        before = boxes.draw(root, whole, _applied(row), work).data
        return boxes.grown_work(work, before, self._revision_file(photo, number), self._tapped(photo["id"], number))

    def _tapped(self, photo_id: str, number: Optional[int]) -> bool:
        """Whether a tap is among what made this version."""
        seen: set[int] = set()
        while number is not None and number not in seen:
            seen.add(number)
            row = self._one("SELECT source, based_on FROM revision_sources WHERE photo_id = ? AND number = ?",
                            photo_id, number)
            if row is None or row["source"] == "tap":
                return row is not None
            number = row["based_on"]
        return False

    def has_box_row(self, photo_id: str, number: int) -> bool:
        return self._box_row(photo_id, number) is not None

    def _whole_cutout(self, photo: sqlite3.Row, revision: int) -> int:
        """The version with everything the model found, that this one was made from. When that isn't known or stored
        any more, this version itself: a box then takes away only from what it shows."""
        row = self._box_row(photo["id"], revision)
        number: Optional[int] = row["root"] if row else revision
        seen: set[int] = set()
        while row is None and number is not None and number not in seen:
            seen.add(number)
            made = self._one("SELECT source, based_on FROM revision_sources WHERE photo_id = ? AND number = ?",
                             photo["id"], number)
            if made is None or made["source"] == "model":
                break
            number = made["based_on"]
        stored = number is not None and self._one(
            "SELECT file FROM revisions WHERE photo_id = ? AND number = ? AND name = 'nobg'", photo["id"], number)
        return number if stored and self._path(photo["batch_id"], stored["file"]).exists() else revision

    def _retaken_at(self, photo_id: str) -> int:
        """Versions up to this number are of the photo before a retake."""
        return self._one("SELECT COALESCE(MAX(number), 0) n FROM revisions WHERE photo_id = ? AND name = ?",
                         photo_id, REPLACED)["n"]

    def _current_cutout(self, photo: sqlite3.Row) -> Optional[int]:
        """The cutout the seller sees when they open the photo: the saved edit's, also after an Undo; without one a
        batch photo's chosen cutout, or a single photo's newest."""
        own = self._own_cutouts(photo["id"])
        state = json.loads(self._edit(photo["id"])[1])
        source = state.get("source") if isinstance(state, dict) else None
        number = source.get("cutoutRevision") if isinstance(source, dict) else None
        if type(number) is int and number in own:
            return number
        if self._one("SELECT 1 FROM batches WHERE id = ? AND kind != 'single'", photo["batch_id"]):
            return photo["cutout"]
        return own[-1] if own else None

    def set_box(self, owner: str, photo_id: str, box: Optional[boxes.Box], revision: Optional[int],
                newest: Optional[int], batch_id: Optional[str] = None) -> Optional[int]:
        """Put the box here, or with None use the whole photo. Returns the new cutout version, without a model run;
        None while there is no cutout yet (it gets the box when it is made). revision may be an older version, after an
        Undo; newest is the newest one the caller knows: with a newer one, 409, as the seller hasn't seen it."""
        token = self.hold(photo_id)  # its files stay where they are until the new version is saved
        try:
            with self._tx() as db:
                photo = self._editable(owner, photo_id, batch_id)
                if revision is not None and revision not in self._own_cutouts(photo_id) and self._one(
                        "SELECT 1 FROM revisions WHERE photo_id = ? AND number = ? AND name = 'nobg'", photo_id, revision):
                    raise ApiError(409, "picture_changed", "This photo was retaken. Load it again.")
                shown = self._current_cutout(photo)
                if revision is None and shown is not None:
                    raise ApiError(409, "cutout_ready", "This photo's background was just removed. Load it again.")
                if revision is None:
                    self._set_waiting_box(db, photo_id, box)
                    db.execute("UPDATE photos SET revision = ? WHERE id = ?", (self._bump(photo["batch_id"]), photo_id))
                    return None
                current = self._revision_file(photo, revision)
                if self._one("SELECT name FROM revisions WHERE photo_id = ? AND number = ?",
                             photo_id, revision)["name"] != "nobg":
                    raise ApiError(422, "not_a_cutout", "The box changes a cutout. Remove the background first.")
                row = self._box_row(photo_id, revision)
                old = _box_of(row) if row else None
                if self.newest_cutout(photo_id) > (newest or 0):
                    raise _cutout_changed()
                if old == box and not (row and row["failed"]):
                    return revision
                root = self._whole_cutout(photo, revision)
                whole = self._revision_file(photo, root)
            if row:
                work = self._work(photo, revision)
            else:
                work = boxes.first_work(whole, current, self._tapped(photo_id, revision)) if root != revision else None
            drawn = boxes.draw(root, whole, box, work)
            if row and row["number"] == revision:
                drawn.work_of = row["work"]  # unchanged: not stored again
            number = self.save_revision(owner, photo_id, "nobg", drawn.data, batch_id, drawn.thumb if batch_id else None,
                                        source="box", based_on=revision, boxed=drawn, newest=newest)
            return number
        finally:
            self.release_hold(token)

    def _box_again(self, photo_id: str, number: int, box: Optional[boxes.Box]) -> int:
        """The box that was moved while this version was being made. If that fails, the version stays as it is."""
        photo = self._one("SELECT p.batch_id, b.owner, b.kind FROM photos p JOIN batches b ON b.id = p.batch_id"
                          " WHERE p.id = ?", photo_id)
        if photo is None:
            return number  # deleted in the meantime
        try:
            made = self.set_box(photo["owner"], photo_id, box, number, self.newest_cutout(photo_id),
                                None if photo["kind"] == "single" else photo["batch_id"])
        except Exception:
            logger.exception("The box moved in the meantime could not be put on version %d of %s", number, photo_id)
            with self._tx() as db:
                if self._one("SELECT 1 FROM revisions WHERE photo_id = ? AND number = ?", photo_id, number):
                    row = self._box_row(photo_id, number)
                    db.execute("INSERT OR IGNORE INTO cutout_boxes (photo_id, number, root, touches, cut, left_out,"
                               " empty, failed) VALUES (?, ?, ?, '[]', '[]', 0, 0, 0)",
                               (photo_id, number, row["root"] if row else number))
                    if box and (row is None or _applied(row) is None):
                        db.execute("UPDATE cutout_boxes SET x = ?, y = ?, w = ?, h = ?, failed = 1"
                                   " WHERE photo_id = ? AND number = ?", (*box, photo_id, number))
            return number
        return number if made is None else made

    def _box_info(self, photo: sqlite3.Row, at: Optional[int] = None) -> dict:
        """The box in API responses: of the cutout the seller has now, or of version `at` just made (or before there is
        one, the box waiting for it), and of each version."""
        versions: dict[str, Optional[dict]] = {}
        any_box = self._one("SELECT 1 FROM cutout_boxes WHERE photo_id = ?", photo["id"]) is not None
        for number in self._own_cutouts(photo["id"]):
            r = self._box_row(photo["id"], number) if any_box else None
            box = _box_of(r) if r else None
            versions[str(number)] = {
                "box": box.json(), "touches": json.loads(r["touches"]), "cut": json.loads(r["cut"]),
                "left_out": bool(r["left_out"]), "empty": bool(r["empty"]),
                "error": {"code": "box_failed", "message": BOX_FAILED} if r["failed"] else None} if box else None
        shown = at or self._current_cutout(photo)
        if shown is None:
            waiting = self._waiting_box(photo["id"])
            return {"box": waiting.json() if waiting else None, "box_result": None, "cutout_boxes": versions}
        now = versions.get(str(shown))
        result = {"revision": shown, **{k: now[k] for k in ("touches", "cut", "left_out", "empty", "error")}} if now else None
        return {"box": now["box"] if now else None, "box_result": result, "cutout_boxes": versions}

    def photo_box(self, owner: str, batch_id: str, photo_id: str, at: Optional[int]) -> dict:
        return self._box_info(self._photo(owner, batch_id, photo_id), at)

    def drop_cutout(self, owner: str, image_id: str, number: int, batch: Optional[str] = None) -> None:
        """Drop a cutout made by a tap that another size replaced, unless something still needs it."""
        with self._tx() as db:
            photo = self._editable(owner, image_id, batch)
            rows = [r for r in self._droppable(image_id) if r["number"] == number and r["name"] == "nobg"]
            self._drop(db, rows)
        self._delete_revision_files(photo["batch_id"], rows)

    # --- Retake: a new photo in place of this one, keeping its look; Undo brings the old one back for 24 h

    def replace_photo(self, owner: str, photo_id: str, upload_bytes: int, prepared: Any, base_revision: int,
                      batch_id: Optional[str] = None, box: Optional[boxes.Box] = None,
                      extras: Sequence[photo_extras.Extra] = ()) -> dict:
        """The new photo becomes this photo's original. Returns the new edit, the size, whether a cutout was
        queued, how many covers were dropped and until when Undo works."""
        size = len(prepared.data) + len(prepared.thumb)
        self._check_disk(size)
        stamp = secrets.token_hex(4)
        with self._tx() as db:
            photo = self._editable(owner, photo_id, batch_id)
            if photo["state"] == "working":
                raise ApiError(409, "busy", "This photo's background is being removed. Retake it after that.")
            revision, old_text = self._edit(photo_id)
            if revision != base_revision:
                raise ApiError(409, "edit_conflict", "This photo was changed somewhere else. Load it again.")
            folder = photo["batch_id"]
            earlier = self._all("SELECT * FROM revisions WHERE photo_id = ? AND name = ?", photo_id, REPLACED)
            kept = {"original": f"{photo_id}-{stamp}-was{photo['ext']}", "thumb": f"{photo_id}-{stamp}-was-thumb.webp"}
            # What came with the old photo stays with it, under the names it has
            old_extras = [dict(r) for r in self._extras(photo_id) if self._path(folder, r["file"]).is_file()]
            kept.update({r["kind"]: r["file"] for r in old_extras})
            unused = {r["file"]: r["bytes"] for r in self._all("SELECT file, bytes FROM photo_extras WHERE photo_id = ?",
                                                               photo_id) if r["file"] not in kept.values()}
            moved: list[tuple[Path, Path]] = []
            new_files = [f"{photo_id}{prepared.ext}", f"{photo_id}-thumb.webp"]
            try:
                # A cached phone preview of the original would show the old pixels: made again when asked for
                drop_previews(self._path(folder, self._file_name(photo, "original")))  # thumb: new
                for kind, name in (("original", kept["original"]), ("thumb", kept["thumb"])):
                    source = self._path(folder, self._file_name(photo, kind))
                    os.replace(source, self._path(folder, name))
                    moved.append((self._path(folder, name), source))
                self._put(folder, new_files[0], prepared.data)
                self._put(folder, new_files[1], prepared.thumb)
                state, dropped = _keep_look(json.loads(old_text))
                self._drop_text_read(db, photo_id)
                collages = self._retake_collages(db, photo_id, prepared, stamp, moved)
                until = time.time() + REPLACED_KEPT
                fields = ("ext", "width", "height", "taken_at", "upload_bytes", "state", "error", "cutout", "review",
                          "needs_review", "doubt", "guess")
                snapshot = {"until": until, "files": kept, "edit": old_text, "collages": collages,
                            "box": self._waiting_box(photo_id), "other_versions": self._other_versions(photo_id),
                            "extras": old_extras,
                            **{k: photo[k] for k in fields}}
                note = json.dumps(snapshot).encode()
                self._put(folder, f"{photo_id}-{stamp}-was.json", note)
                old_files = sum(self._path(folder, n).stat().st_size for n in kept.values())
                # The row holds the old photo's bytes from now on; they were counted already
                self._add_revision(db, photo_id, REPLACED, f"{photo_id}-{stamp}-was.json", old_files + len(note))
                text = json.dumps(state, separators=(",", ":"))
                if revision:
                    db.execute("REPLACE INTO edits VALUES (?, ?, ?)", (photo_id, revision + 1, text))
                in_batch = batch_id is not None
                queued = in_batch or bool(state and state.get("source", {}).get("removeBackground"))
                db.execute(
                    "UPDATE photos SET ext = ?, width = ?, height = ?, taken_at = ?, upload_bytes = ?, cutout = NULL,"
                    " review = 'unreviewed', needs_review = NULL, doubt = NULL, error = NULL, attempts = 0,"
                    " started = NULL, stored_bytes = stored_bytes + ?, revision = ? WHERE id = ?",
                    (prepared.ext, prepared.width, prepared.height, prepared.taken_at, upload_bytes,
                     size - old_files - sum(unused.values())
                     + (len(text) - len(old_text) if revision else 0), self._bump(folder), photo_id))
                self._set_waiting_box(db, photo_id, box)  # the old one fitted the old photo
                self._set_other_versions(db, photo_id, [[1, photo["last_number"]]])
                db.execute("DELETE FROM photo_extras WHERE photo_id = ?", (photo_id,))
                new_files += self._add_extras(db, folder, photo_id, extras)
                if queued:
                    if not in_batch:
                        db.execute("UPDATE batches SET mode = 'active', model = COALESCE(NULLIF(model, ''), ?),"
                                   " last_claim = ? WHERE id = ?", (CUTOUT_MODEL, time.time(), folder))
                    db.execute("UPDATE photos SET state = 'waiting' WHERE id = ?", (photo_id,))
                self._drop_replaced(db, earlier)
            except BaseException:
                for now, before in reversed(moved):
                    os.replace(now, before)
                extra = [*new_files[2:], *([new_files[0]] if new_files[0] != self._file_name(photo, "original") else [])]
                self._discard(folder, f"{photo_id}-{stamp}-was.json", *extra)
                raise
        self._delete_replaced_files(folder, earlier)
        self._discard(folder, *unused)
        return {"edit": {"revision": revision + 1 if revision else 0, "state": state},
                "width": prepared.width, "height": prepared.height, "cutout": "queued" if queued else "none",
                "covers_dropped": dropped, "undo_until": int(until),
                "collages": [{"id": cid, "covers_dropped": collages[cid]["covers_dropped"]} for cid in sorted(collages)]}

    def undo_replace(self, owner: str, photo_id: str, base_revision: int, batch_id: Optional[str] = None) -> dict:
        """The photo and its edit as they were before the latest retake."""
        with self._tx() as db:
            photo = self._editable(owner, photo_id, batch_id)
            row = self._one("SELECT * FROM revisions WHERE photo_id = ? AND name = ?", photo_id, REPLACED)
            folder = photo["batch_id"]
            snapshot = json.loads(self._path(folder, row["file"]).read_text()) if row else None
            if snapshot is None or snapshot["until"] < time.time():
                raise ApiError(410, "replace_expired", "The earlier photo is no longer kept.")
            if photo["state"] == "working":
                raise ApiError(409, "busy", "This photo's background is being removed. Try again after that.")
            revision, text = self._edit(photo_id)
            if revision != base_revision:
                raise ApiError(409, "edit_conflict", "This photo was changed somewhere else. Load it again.")
            current = [self._path(folder, self._file_name(photo, kind)) for kind in ("original", "thumb")]
            freed = sum(p.stat().st_size for p in current if p.is_file()) + self._path(folder, row["file"]).stat().st_size
            retaken = self._all("SELECT file, bytes FROM photo_extras WHERE photo_id = ?", photo_id)
            freed += sum(r["bytes"] for r in retaken)
            for path in current:
                path.unlink(missing_ok=True)
            drop_previews(current[0])  # the retaken photo's
            drop_previews(self._path(folder, f"{photo_id}{snapshot['ext']}"))
            os.replace(self._path(folder, snapshot["files"]["original"]), self._path(folder, f"{photo_id}{snapshot['ext']}"))
            os.replace(self._path(folder, snapshot["files"]["thumb"]), self._path(folder, f"{photo_id}-thumb.webp"))
            old = json.loads(snapshot["edit"])
            if revision:
                db.execute("REPLACE INTO edits VALUES (?, ?, ?)", (photo_id, revision + 1, snapshot["edit"]))
            state = snapshot["state"] if snapshot["state"] in ("done", "failed") else "done"
            if batch_id is None and _in_progress(photo):
                db.execute("UPDATE batches SET mode = 'manual' WHERE id = ?", (folder,))
            db.execute(
                "UPDATE photos SET ext = ?, width = ?, height = ?, taken_at = ?, upload_bytes = ?, state = ?, error = ?,"
                " cutout = ?, review = ?, needs_review = ?, doubt = ?, stored_bytes = stored_bytes - ?, revision = ?"
                " WHERE id = ?",
                (snapshot["ext"], snapshot["width"], snapshot["height"], snapshot["taken_at"], snapshot["upload_bytes"],
                 state, snapshot["error"] if state == "failed" else None, snapshot["cutout"], snapshot["review"],
                 snapshot["needs_review"], snapshot["doubt"],
                 freed + (len(text) - len(snapshot["edit"]) if revision else 0), self._bump(folder), photo_id))
            db.execute("DELETE FROM revisions WHERE photo_id = ? AND number = ?", (photo_id, row["number"]))
            collages = self._undo_collages(db, photo_id, snapshot.get("collages") or {})
            self._set_other_versions(db, photo_id, [*(snapshot.get("other_versions") or []),
                                                    [row["number"], photo["last_number"]]])
            if "box" in snapshot:  # not after a retake by an older version, which left the box where it was
                self._set_waiting_box(db, photo_id, boxes.Box(*snapshot["box"]) if snapshot["box"] else None)
            db.execute("DELETE FROM photo_extras WHERE photo_id = ?", (photo_id,))
            for old_extra in snapshot.get("extras") or []:
                self._set_extra(db, photo_id, *(old_extra[k] for k in ("kind", "file", "bytes", "info")))
        self._discard(folder, row["file"], *(r["file"] for r in retaken))
        return {"edit": {"revision": revision + 1 if revision else 0, "state": old},
                "width": snapshot["width"], "height": snapshot["height"], "collages": collages}

    def _retake_collages(self, db: sqlite3.Connection, photo_id: str, prepared: Any, stamp: str,
                         moved: list[tuple[Path, Path]]) -> dict:
        """Collages using the photo show the new one: their own copy of the original is swapped (the old copy is
        kept for Undo) and their layers of it lose what fitted the old pixels: the cutout, brush strokes and
        covers, which would hide the wrong place. Frames and labels stay."""
        changed = {}
        for copy in db.execute("SELECT * FROM collage_files WHERE image_id = ? AND number = 0", (photo_id,)).fetchall():
            cid = copy["collage_id"]
            old_path = self._path(cid, copy["file"])
            kept = f"{photo_id}-0-{stamp}-was{old_path.suffix}"
            drop_small_copies(old_path)
            os.replace(old_path, self._path(cid, kept))
            moved.append((self._path(cid, kept), old_path))
            new_name = f"{photo_id}-0{prepared.ext}"
            self._put(cid, new_name, prepared.data)
            db.execute("UPDATE collage_files SET file = ? WHERE collage_id = ? AND image_id = ? AND number = 0",
                       (new_name, cid, photo_id))
            layers, covers = {}, 0
            row = db.execute("SELECT state FROM collages WHERE id = ?", (cid,)).fetchone()
            if row is not None:
                state = json.loads(row["state"])
                for layer in state.get("layers") or []:
                    if (layer.get("photo") or {}).get("imageId") == photo_id:
                        edit = layer.get("edit") or {}
                        layers[layer["id"]] = json.loads(json.dumps(edit))
                        source = edit.get("source") or {}
                        edit["source"] = {"removeBackground": bool(source.get("removeBackground", True))}
                        edit["brush"] = []
                        if edit.get("covers"):
                            covers += len(edit["covers"])
                            edit["covers"] = []  # its version 2 stays
                        layer["edit"] = edit
                db.execute("UPDATE collages SET revision = revision + 1, state = ?, updated = ? WHERE id = ?",
                           (json.dumps(state, separators=(",", ":")), time.time(), cid))
            changed[cid] = {"file": copy["file"], "kept": kept, "new": new_name, "layers": layers,
                            "covers_dropped": covers}
        return changed

    def _undo_collages(self, db: sqlite3.Connection, photo_id: str, collages: dict) -> list[str]:
        restored = []
        for cid, saved in collages.items():
            if self._one("SELECT 1 FROM collage_files WHERE collage_id = ? AND image_id = ? AND number = 0",
                         cid, photo_id) is None:
                continue  # the collage or its copy is gone
            self._path(cid, saved["new"]).unlink(missing_ok=True)
            for name in (saved["new"], saved["file"]):
                drop_small_copies(self._path(cid, name))
            os.replace(self._path(cid, saved["kept"]), self._path(cid, saved["file"]))
            db.execute("UPDATE collage_files SET file = ? WHERE collage_id = ? AND image_id = ? AND number = 0",
                       (saved["file"], cid, photo_id))
            row = db.execute("SELECT state FROM collages WHERE id = ?", (cid,)).fetchone()
            if row is not None:
                state = json.loads(row["state"])
                for layer in state.get("layers") or []:
                    if layer.get("id") in saved["layers"] and (layer.get("photo") or {}).get("imageId") == photo_id:
                        layer["edit"] = saved["layers"][layer["id"]]
                db.execute("UPDATE collages SET revision = revision + 1, state = ?, updated = ? WHERE id = ?",
                           (json.dumps(state, separators=(",", ":")), time.time(), cid))
            restored.append(cid)
        return sorted(restored)

    def _drop_replaced(self, db: sqlite3.Connection, rows: list) -> None:
        """The kept files count in the row's bytes, which _drop takes off the photo."""
        self._drop(db, rows)

    def _delete_replaced_files(self, folder: str, rows: list) -> None:
        for row in rows:
            note = self._path(folder, row["file"])
            try:
                snapshot = json.loads(note.read_text())
            except (OSError, ValueError):
                snapshot = {}
            for name in (*(snapshot.get("files") or {}).values(), row["file"]):
                self._path(folder, name).unlink(missing_ok=True)
            for cid, saved in (snapshot.get("collages") or {}).items():
                self._path(cid, saved["kept"]).unlink(missing_ok=True)

    def _delete_revision_files(self, batch_id: str, rows: list[sqlite3.Row]) -> None:
        for row in rows:
            path = self._path(batch_id, row["file"])
            for old in (path, preview_path(path), medium_path(path), path.with_name(_thumb_name(path.name))):
                old.unlink(missing_ok=True)

    def _share_cutout(self, db: sqlite3.Connection, photo_id: str, number: int, source: Path) -> None:
        """A finished cutout reaches every collage using the photo, also while the phone is away.

        It stays unused until a saved collage draws from it, and is then kept.
        """
        for row in db.execute("SELECT DISTINCT collage_id FROM collage_files WHERE image_id = ?", (photo_id,)).fetchall():
            name = f"{photo_id}-{number}{source.suffix}"
            copy_file(source, self._path(row["collage_id"], name))
            db.execute("INSERT OR IGNORE INTO collage_files (collage_id, image_id, number, name, file, unused_since)"
                       " VALUES (?, ?, ?, 'nobg', ?, ?)", (row["collage_id"], photo_id, number, name, time.time()))

    def _superseded(self, image_id: str, name: str) -> list[sqlite3.Row]:
        """Revisions to drop after saving a new one."""
        if name not in PIXEL_EDITS:
            return self._all("SELECT * FROM revisions WHERE photo_id = ? AND name = ? ORDER BY number DESC",
                             image_id, name)[1:]
        count = self._one("SELECT COUNT(*) n FROM revisions WHERE photo_id = ? AND name IN (?, ?)", image_id, *PIXEL_EDITS)
        return self._droppable(image_id)[:max(count["n"] - MAX_PIXEL_REVISIONS, 0)]

    def _droppable(self, photo_id: str) -> list[sqlite3.Row]:
        """Cutouts and touch-ups nobody needs, oldest first.

        Never the first cutout, the newest edit, what the saved edit uses, or what a waiting ZIP was planned with.
        """
        edits = self._all("SELECT * FROM revisions WHERE photo_id = ? AND name IN (?, ?) ORDER BY number",
                          photo_id, *PIXEL_EDITS)
        if len(edits) < 3:
            return []
        saved = json.loads(self._edit(photo_id)[1])
        source = saved.get("source") if saved else None
        in_use = [n for key in ("cutoutRevision", "originalRevision")
                  if isinstance(source, dict) and type(n := source.get(key)) is int]
        first_cutout = next((r["number"] for r in edits if r["name"] == "nobg"), None)
        any_box = self._one("SELECT 1 FROM cutout_boxes WHERE photo_id = ?", photo_id) is not None
        roots = [row["root"] for r in edits if any_box and (row := self._box_row(photo_id, r["number"]))]  # the whole
        # cutouts: a box can be moved only while they are kept
        keep = {first_cutout, edits[-1]["number"], *in_use, *roots}
        plans = "".join(r["plan"] for r in self._all(
            "SELECT plan FROM exports WHERE status IN ('waiting', 'working')"
            " AND batch_id = (SELECT batch_id FROM photos WHERE id = ?)", photo_id))
        return [r for r in edits if r["number"] not in keep and r["file"] not in plans]

    def _drop(self, db: sqlite3.Connection, rows: list[sqlite3.Row], keep_work: Optional[int] = None) -> None:
        """keep_work: the version whose stored work (cutout_work) the version saved next uses too."""
        for row in rows:
            db.execute("DELETE FROM revisions WHERE photo_id = ? AND number = ?", (row["photo_id"], row["number"]))
            db.execute("UPDATE photos SET stored_bytes = stored_bytes - ? WHERE id = ?", (row["bytes"], row["photo_id"]))
        for photo_id in {row["photo_id"] for row in rows}:
            self._drop_unused_work(db, photo_id, keep_work)

    def _make_room(self, batch_id: str, photo_id: str, incoming: int) -> list[sqlite3.Row]:
        """Old cutouts to drop so that a new one fits in a full batch: this photo's first, then the others'."""
        missing = self._used_bytes(batch_id) + incoming - MAX_BATCH_BYTES
        others = self._all("SELECT id FROM photos WHERE batch_id = ? AND id != ? ORDER BY position", batch_id, photo_id)
        rows: list[sqlite3.Row] = []
        for candidate in (photo_id, *(p["id"] for p in others)):
            for row in self._droppable(candidate) if missing > 0 else []:
                if missing > 0:
                    rows.append(row)
                    missing -= row["bytes"]
        if missing > 0:
            raise ApiError(409, "batch_full", "This batch has reached its storage limit.")
        return rows

    def image_info(self, owner: str, image_id: str, used: bool = True, at: Optional[int] = None) -> dict:
        """The state of a photo in API responses, with versions oldest first. Being listed is not `used`."""
        image = self._image(owner, image_id, used=used)
        rows = self._all("SELECT name, MAX(number) n FROM revisions WHERE photo_id = ? AND name != ? GROUP BY name"
                         " ORDER BY n", image_id, REPLACED)
        return {"versions": [r["name"] for r in rows], "version_revisions": {r["name"]: r["n"] for r in rows},
                "width": image["width"], "height": image["height"], "created_at": _iso(image["created"]),
                **self._progress(image),
                # used now, so kept this long from now (STUDIO_RETENTION_HOURS)
                "expires_at": _iso(max(_last_use(image, used) + SINGLE_RETENTION, self.held_until(image["batch_id"]))),
                "error": _error_json(image["error"]), "edit_revision": self._edit(image_id)[0],
                **_review_json(image), **self._edges_of(image),
                "item_id": image["batch_id"] if image["kind"] == "single" else None,
                "shot_id": image["shot_id"], "shot_index": image["shot_index"],
                "cutout_sources": self.cutout_sources(image_id), **self._box_info(image, at),
                **self._extras_info(image)}

    def _edges_of(self, photo: sqlite3.Row) -> dict:
        """The edge check of the cutout in version_revisions["nobg"]: a single photo's newest, a batch photo's chosen."""
        current = photo["cutout"] if photo["kind"] != "single" else -1
        row = self._one("SELECT number, edge_check FROM revisions WHERE photo_id = ? AND name = 'nobg'"
                        " ORDER BY number = ? DESC, number DESC LIMIT 1", photo["id"], current)
        return {**_edges_json(row["edge_check"] if row else None, row["number"] if row else None),
                "edge_contact": self._contact_of(photo)}

    def _contact_of(self, photo: sqlite3.Row) -> Optional[float]:
        """edge_contact of the photo as it is now: a retake and its Undo leave the other photo's cutouts here too.
        Corrections carry it on; a moved box is measured anew."""
        for row in self._all("SELECT edge_check FROM revisions WHERE photo_id = ? AND name = 'nobg'"
                             " AND edge_check IS NOT NULL ORDER BY number DESC", photo["id"]):
            check = json.loads(row["edge_check"])
            if "contact_of" in check and check["contact_of"] == photo["upload_bytes"]:
                return _contact_json(check)
        return None

    def count_choice(self, name: str) -> dict:
        """"Check the edges" or "Keep as is" was chosen: one more, and nothing else is kept."""
        with self._tx() as db:
            db.execute("INSERT INTO counters VALUES (?, 1) ON CONFLICT (name) DO UPDATE SET n = n + 1", (name,))
        return self.choices()

    def choices(self) -> dict:
        counts = {r["name"]: r["n"] for r in self._all("SELECT * FROM counters WHERE name LIKE 'edges.%'")}
        return {k: counts.get(f"edges.{k}", 0) for k in ("check_edges", "keep_as_is")}

    def set_processing(self, owner: str, image_id: str, active: bool, error: Optional[str] = None) -> None:
        """Record background removal, so a client that lost its connection can see how it went."""
        with self._tx():
            image = self._image(owner, image_id)
            if active and _in_progress(image):  # a client that lost its connection may ask again
                raise ApiError(409, "already_processing", "This photo is already being processed.")
            self._set_state(image, "working" if active else "failed" if error else "done", error)

    # A queued single photo is a batch in mode "active", which the batch worker picks up

    def queue_cutout(self, owner: str, image_id: str, model: str) -> bool:
        """Returns False if the photo already has a cutout and the last try did not fail."""
        with self._tx() as db:
            image = self._image(owner, image_id)
            if _in_progress(image):
                return True
            if image["state"] == "done" and self._one(
                    "SELECT 1 FROM revisions WHERE photo_id = ? AND name = 'nobg'", image_id):
                return False
            db.execute("UPDATE batches SET mode = 'active', model = ?, last_claim = ? WHERE id = ?",
                       (model, time.time(), image["batch_id"]))
            db.execute("UPDATE photos SET attempts = 0, started = NULL WHERE id = ?", (image_id,))
            self._set_state(image, "waiting", None)
            return True

    def withdraw_cutout(self, owner: str, image_id: str) -> None:
        """Take a waiting photo out of the queue. One that is being processed is finished."""
        with self._tx() as db:
            image = self._image(owner, image_id)
            if image["state"] == "waiting":
                # An item's other photos stay queued: only this one goes idle
                db.execute("UPDATE photos SET state = 'idle' WHERE id = ?", (image_id,))
                if not self._one("SELECT 1 FROM photos WHERE batch_id = ? AND state = 'waiting'", image["batch_id"]):
                    db.execute("UPDATE batches SET mode = 'manual' WHERE id = ?", (image["batch_id"],))
                self._bump(image["batch_id"])

    def _progress(self, image: sqlite3.Row) -> dict:
        running, queued = image["state"] == "working", _in_progress(image) and image["state"] == "waiting"
        reason, ahead = None, 0
        if queued:
            reason = self.waiting_reason or "queue"
            ahead = self._one(
                "SELECT COUNT(*) n FROM photos p JOIN batches b ON b.id = p.batch_id WHERE p.state = 'working'"
                " OR (p.state = 'waiting' AND b.kind = 'single' AND b.mode = 'active'"
                " AND (b.last_claim, b.created) < (SELECT last_claim, created FROM batches WHERE id = ?))",
                image["batch_id"])["n"]
        elif image["id"] in self.short_of_memory:
            reason = "low_memory"
        has_cutout = self._one("SELECT 1 FROM revisions WHERE photo_id = ? AND name = 'nobg'", image["id"]) is not None
        return {"processing": running or queued, "waiting_reason": reason, "ahead": ahead,
                "started_at": _iso(image["started"]) if running and image["started"] else None,
                "progress": _progress_json(image, queued, ahead, has_cutout), **_guess_json(image)}

    def latest_version(self, owner: str, image_id: str, among: Optional[tuple[str, ...]] = None) -> Optional[str]:
        """Most recently saved version, optionally limited to some names. None means the original."""
        names = [v for v in self.image_info(owner, image_id)["versions"] if among is None or v in among]
        return names[-1] if names else None

    def image_name(self, owner: str, image_id: str) -> str:
        return self._image(owner, image_id)["name"]

    def list_images(self, owner: str, client_ids: Optional[list[str]] = None) -> list[tuple[str, str]]:
        """Pairs of image id and file name, oldest first. With client_ids, only the photos sent with those
        (POST /api/upload client_id): "did these arrive?" """
        only = ""
        if client_ids is not None:
            only = (" AND p.id IN (SELECT photo_id FROM upload_ids WHERE owner = b.owner AND client_id IN"
                    f" ({','.join('?' * len(client_ids))}))")
        rows = self._all("SELECT p.id, p.name FROM photos p JOIN batches b ON b.id = p.batch_id"
                         f" WHERE b.owner = ? AND b.kind = 'single' AND {_SHOWN} AND {_PHOTO_SHOWN}{only}"
                         " ORDER BY b.created, b.rowid, p.position", owner, *(client_ids or []))
        return [(r["id"], r["name"]) for r in rows]

    def delete_image(self, owner: str, image_id: str, collages: Optional[str] = None) -> float:
        """Hidden at once, deleted for good after a few seconds (purge_deleted). Returns until when restore()
        can bring it back."""
        image = self._image(owner, image_id, ("single", "background"), used=False)
        self._check_collages(image_id, collages, act=False)
        if image["kind"] == "single" and len(self._item_photos(image["batch_id"])) > 1:
            return self._delete_photo_later(owner, image, collages)
        return self.delete_later(image["batch_id"], collages)

    def _delete_photo_later(self, owner: str, image: sqlite3.Row, collages: Optional[str]) -> float:
        """One photo of an item: hidden at once, the item stays. If it was the main photo, the next one is main
        and gets its cutout."""
        until = time.time() + UNDO_DELETE_SECONDS
        was_main = self._item_photos(image["batch_id"])[0]["id"] == image["id"]
        with self._tx() as db:
            db.execute("INSERT OR REPLACE INTO deleting_photos VALUES (?, ?, ?, ?)",
                       (image["id"], image["batch_id"], until, collages))
            self._bump(image["batch_id"], seller=True)
        if was_main:
            self._cut_main(owner, image["batch_id"])
        if UNDO_DELETE_SECONDS <= 0:
            self.purge_deleted(everything=True)
        return until

    def restore_image(self, owner: str, image_id: str) -> None:
        """Undo deleting a photo: one photo of an item, or a photo with its own item."""
        row = self._one("SELECT dp.until FROM deleting_photos dp JOIN batches b ON b.id = dp.batch_id"
                        " WHERE dp.photo_id = ? AND b.owner = ?", image_id, owner)
        if row is None:
            return self.restore(owner, self.single_batch(owner, image_id))
        if row["until"] < time.time():
            raise ApiError(410, "undo_expired", "This was already deleted.")
        with self._tx() as db:
            batch = self._one("SELECT batch_id FROM deleting_photos WHERE photo_id = ?", image_id)["batch_id"]
            db.execute("DELETE FROM deleting_photos WHERE photo_id = ?", (image_id,))
            self._bump(batch, seller=True)

    def delete_later(self, batch_id: str, collages: Optional[str] = None) -> float:
        """For a single photo's or a collage's own batch."""
        with self._tx() as db:
            until = self._mark_deleting(db, batch_id, collages)
        if UNDO_DELETE_SECONDS <= 0:  # no undo: gone now
            self.purge_deleted(everything=True)
        return until

    def _mark_deleting(self, db: sqlite3.Connection, batch_id: str, collages: Optional[str] = None) -> float:
        """delete_later's record, inside a caller's transaction. The caller purges if UNDO_DELETE_SECONDS <= 0."""
        until = time.time() + UNDO_DELETE_SECONDS
        db.execute("INSERT OR REPLACE INTO deleting VALUES (?, ?, ?)", (batch_id, until, collages))
        return until

    def restore(self, owner: str, batch_id: str) -> None:
        """Undo a delete_later. 410 once it is too late (or never was), 409 if it isn't being deleted."""
        with self._tx() as db:
            row = self._one("SELECT d.until FROM deleting d JOIN batches b ON b.id = d.batch_id"
                            " WHERE d.batch_id = ? AND b.owner = ?", batch_id, owner)
            if row is None or row["until"] < time.time():
                if row is None and self._one("SELECT 1 FROM batches WHERE id = ? AND owner = ?", batch_id, owner):
                    raise ApiError(409, "not_deleted", "This was not deleted.")
                raise ApiError(410, "undo_expired", "This was already deleted.")
            db.execute("DELETE FROM deleting WHERE batch_id = ?", (batch_id,))

    def single_batch(self, owner: str, image_id: str) -> str:
        """The batch of a single photo, whether shown or being deleted. 410 if there is none."""
        row = self._one("SELECT b.id FROM photos p JOIN batches b ON b.id = p.batch_id WHERE p.id = ? AND"
                        " b.owner = ? AND b.kind IN ('single', 'background')", image_id, owner)
        if row is None:
            raise ApiError(410, "undo_expired", "This was already deleted.")
        return row["id"]

    def purge_deleted(self, everything: bool = False) -> None:
        """Deletes for good what was deleted and not restored in time. On start, everything: undo never
        outlives a restart."""
        for row in self._all("SELECT * FROM deleting_photos WHERE ? OR until < ?", everything, time.time()):
            self._check_collages(row["photo_id"], row["collages"] or "keep")
            with self._tx() as db:
                db.execute("DELETE FROM photos WHERE id = ?", (row["photo_id"],))  # and its revisions and edit
                self._bump(row["batch_id"])
            self._delete_photo_files(row["batch_id"], row["photo_id"])
        rows = self._all("SELECT d.*, b.kind FROM deleting d JOIN batches b ON b.id = d.batch_id WHERE ? OR d.until < ?",
                         everything, time.time())
        for row in rows:
            if row["kind"] in ("single", "background"):
                # Collages that started using it since keep their copy: nobody was asked about them
                for photo in self._all("SELECT id FROM photos WHERE batch_id = ?", row["batch_id"]):
                    self._check_collages(photo["id"], row["collages"] or "keep")
            self._delete_batch(row["batch_id"])

    def _check_collages(self, image_id: str, collages: Optional[str], act: bool = True) -> None:
        """Deleting a photo a collage uses asks first: keep it in the collages, or delete them too."""
        # A collage waiting out its undo window no longer counts: if it comes back, it has its own copies
        using = [r["collage_id"] for r in self._all(
            "SELECT DISTINCT collage_id FROM collage_files WHERE image_id = ?"
            " AND collage_id NOT IN (SELECT batch_id FROM deleting)", image_id)]
        if not using:
            return
        if collages == "delete":
            for collage_id in using if act else []:
                self._delete_batch(collage_id)
        elif collages != "keep":
            raise ApiError(409, "used_in_collage", f"This photo is in {len(using)} collage"
                           f"{'s' if len(using) > 1 else ''}.", extra={"collages": using})

    # --- items (UX Items §7): a single photo's own batch is its item, which may hold more photos of the same thing

    def _item(self, owner: str, item_id: str, used: bool = True) -> sqlite3.Row:
        row = self._one(f"SELECT * FROM batches b WHERE id = ? AND owner = ? AND kind = 'single' AND {_SHOWN}",
                        item_id, owner)
        if row is None:
            raise not_found("Item")
        if used and row["last_activity"] < time.time() - 60:  # opening any of it keeps all of it
            with self._tx() as db:
                db.execute("UPDATE batches SET last_activity = ? WHERE id = ?", (time.time(), item_id))
        return row

    def _item_photos(self, item_id: str) -> list[sqlite3.Row]:
        """Shown photos in order: the first is the main photo."""
        return self._all(f"SELECT * FROM photos p WHERE batch_id = ? AND {_PHOTO_SHOWN} ORDER BY position", item_id)

    def item_info(self, owner: str, item_id: str, used: bool = True) -> dict:
        item = self._item(owner, item_id, used)
        photos = self._item_photos(item_id)
        guess = photos[0]["guess"] if photos else None
        return {"id": item_id, "title": item["title"] or "", "category": item["category"], "no_wear": bool(item["no_wear"]),
                "guess": json.loads(guess) if guess and guess != "none" else None,
                "photo_ids": [p["id"] for p in photos],
                "shots": {p["id"]: {"shot_id": p["shot_id"], "shot_index": p["shot_index"]} for p in photos if p["shot_id"]},
                "real_background": [p["id"] for p in photos if p["real_background"]],
                "cutouts": self._cutout_counts(photos),
                "created_at": _iso(item["created"]), "last_used_at": _iso(_last_use(item, used)),
                "expires_at": _iso(max(_last_use(item, used) + SINGLE_RETENTION, self.held_until(item_id))),
                "revision": item["item_revision"]}  # seller changes only: cutouts finishing never move it

    def _cutout_counts(self, photos: list[sqlite3.Row]) -> dict:
        """For "Cleaning 3 of 8 photos…" and "2 photos still have their real background": done, queued (waiting or
        being cut out) and none (never cut out, not kept whole). Photos kept with their real background count in
        none of them."""
        counts = {"done": 0, "queued": 0, "none": 0}
        cut = {r["photo_id"] for r in self._all(
            "SELECT DISTINCT photo_id FROM revisions WHERE name = 'nobg' AND photo_id IN"
            " (SELECT id FROM photos WHERE batch_id = ?)", photos[0]["batch_id"])} if photos else set()
        active = self._one("SELECT mode FROM batches WHERE id = ?", photos[0]["batch_id"])["mode"] == "active" if photos else False
        for p in photos:
            if p["real_background"]:
                continue
            if p["state"] == "working" or (p["state"] == "waiting" and active):
                counts["queued"] += 1
            elif p["id"] in cut:
                counts["done"] += 1
            else:
                counts["none"] += 1
        return counts

    def single_items(self, owner: str) -> list[dict]:
        """Items (not a batch's groupings, which items() lists). Oldest first, as /api/images. Items whose every photo is being deleted are left out."""
        rows = self._all(f"SELECT id FROM batches b WHERE owner = ? AND kind = 'single' AND {_SHOWN} AND EXISTS"
                         f" (SELECT 1 FROM photos p WHERE p.batch_id = b.id AND {_PHOTO_SHOWN}) ORDER BY created", owner)
        return [self.item_info(owner, r["id"], used=False) for r in rows]

    def patch_item(self, owner: str, item_id: str, base_revision: int, title: Optional[str] = None,
                   category: Optional[str] = None, photo_ids: Optional[list[str]] = None,
                   no_wear: Optional[bool] = None) -> dict:
        """photo_ids is the whole new order (reorder, make main). A new main photo gets its cutout."""
        with self._tx() as db:
            item = self._item(owner, item_id)
            if item["item_revision"] != base_revision:
                raise ApiError(409, "edit_conflict", "This item was changed somewhere else. Load it again.")
            photos = self._item_photos(item_id)
            main = photos[0]["id"] if photos else None
            if photo_ids is not None:
                if sorted(photo_ids) != sorted(p["id"] for p in photos):
                    raise ApiError(422, "invalid_items", "List each of the item's photos once.")
                # Photos being deleted go last, so an undo brings them back after the rest
                hidden = self._all("SELECT id FROM photos p WHERE batch_id = ? AND NOT " + _PHOTO_SHOWN, item_id)
                for position, photo_id in enumerate([*photo_ids, *(h["id"] for h in hidden)]):
                    db.execute("UPDATE photos SET position = ? WHERE id = ?", (position, photo_id))
            if title is not None:
                db.execute("UPDATE batches SET title = ? WHERE id = ?", (title.strip()[:200], item_id))
            if category is not None:
                db.execute("UPDATE batches SET category = ? WHERE id = ?", (category.strip()[:64] or None, item_id))
            if no_wear is not None:  # "No visible wear": the seller says there's no flaw to photograph
                db.execute("UPDATE batches SET no_wear = ? WHERE id = ?", (int(no_wear), item_id))
            self._bump(item_id, seller=True)
        if photo_ids and photo_ids[0] != main:
            self._cut_main(owner, item_id)
        return self.item_info(owner, item_id)

    def _cut_main(self, owner: str, item_id: str) -> None:
        """The main photo is the one cut out by default (UX Items §8.2): queue it if it has no cutout."""
        photos = self._item_photos(item_id)
        if photos and not photos[0]["real_background"]:
            self.queue_cutout(owner, photos[0]["id"], CUTOUT_MODEL)  # nothing if it has one or is queued

    def keep_real_background(self, photo_id: str) -> None:
        """Set on upload (a size shot with a coin, a screenshot): never queued for a cutout."""
        with self._tx() as db:
            db.execute("UPDATE photos SET real_background = 1 WHERE id = ?", (photo_id,))

    def patch_photo(self, owner: str, item_id: str, photo_id: str, fields: dict) -> dict:
        """shot_id and shot_index: which shot of the shot list a photo is (shot-lists-2026-12-22.json ids); repeated
        shots (flaws) share an id, told apart by shot_index. real_background: the seller keeps this photo's real
        background (UX Items §8): it leaves the queue, and showing it whole is the app's. Unset, it is cut out again
        if it has no cutout."""
        if fields.get("shot_id") is not None:
            _check_shot(fields["shot_id"], fields.get("shot_index"))
        with self._tx() as db:
            self._item(owner, item_id)
            photo = self._one(f"SELECT * FROM photos p WHERE id = ? AND batch_id = ? AND {_PHOTO_SHOWN}",
                              photo_id, item_id)
            if photo is None:
                raise not_found("Image")
            if "shot_id" in fields:
                db.execute("UPDATE photos SET shot_id = ?, shot_index = ? WHERE id = ?",
                           (fields["shot_id"], fields.get("shot_index") if fields["shot_id"] else None, photo_id))
            if "real_background" in fields:
                db.execute("UPDATE photos SET real_background = ? WHERE id = ?", (int(fields["real_background"]), photo_id))
            self._bump(item_id, seller=True)
        if fields.get("real_background") is True:
            self.withdraw_cutout(owner, photo_id)
        elif fields.get("real_background") is False and photo["real_background"]:
            self.queue_cutout(owner, photo_id, CUTOUT_MODEL)  # nothing if it has a cutout
        return self.item_info(owner, item_id)

    def clean_item(self, owner: str, item_id: str) -> dict:
        """"Clean them": queue every photo without a cutout, except those kept with their real background."""
        self._item(owner, item_id)
        for photo in self._item_photos(item_id):
            if not photo["real_background"]:
                self.queue_cutout(owner, photo["id"], CUTOUT_MODEL)
        return self.item_info(owner, item_id)

    def delete_item_photo(self, owner: str, item_id: str, photo_id: str, collages: Optional[str] = None) -> float:
        """One photo; the item stays. Its last photo can't go this way: delete the item (409 last_photo)."""
        photos = self._item_photos(self._item(owner, item_id, used=False)["id"])
        if photo_id not in [p["id"] for p in photos]:
            raise not_found("Image")
        if len(photos) == 1:
            raise ApiError(409, "last_photo", "This is the item's last photo. Delete the item instead.")
        return self.delete_image(owner, photo_id, collages)

    def delete_item(self, owner: str, item_id: str, collages: Optional[str] = None) -> float:
        self._item(owner, item_id, used=False)
        for photo in self._item_photos(item_id):
            self._check_collages(photo["id"], collages, act=False)
        return self.delete_later(item_id, collages)

    def move_to_items(self, owner: str, batch_id: str, item_ids: Optional[list[str]] = None) -> list[str]:
        """"Move to my items" (UX Items §7.1): each batch item becomes an item with its photos in order and its
        listing; its SKU becomes the title. Without item_ids the whole batch moves, each ungrouped photo becoming an
        item of its own. Never automatic. Ids and files stay the photos'; the batch reports them removed."""
        batch = self._batch(owner, batch_id)
        if self._one("SELECT 1 FROM deleting WHERE batch_id = ?", batch_id):
            raise not_found("Batch")
        groups = self.items(batch_id)
        if item_ids is not None:
            known = {g["id"] for g in groups}
            if not item_ids or len(set(item_ids)) != len(item_ids) or not set(item_ids) <= known:
                raise ApiError(422, "invalid_items", "Choose items of this batch, each once.")
            groups = [g for g in groups if g["id"] in item_ids]
        else:
            ungrouped = self._all("SELECT id FROM photos WHERE batch_id = ? AND item_id IS NULL ORDER BY position",
                                  batch_id)
            groups += [{"id": None, "sku": None, "photo_ids": [r["id"]]} for r in ungrouped]
        groups = [g for g in groups if g["photo_ids"]]
        moving = [photo_id for g in groups for photo_id in g["photo_ids"]]
        if self._one(f"SELECT 1 FROM photos WHERE batch_id = ? AND state = 'working' AND id IN"
                     f" ({','.join('?' * len(moving))})", batch_id, *moving):
            raise ApiError(409, "photo_working", "A photo is being cut out. Try again in a moment.")
        self._check_disk()
        new_ids = [secrets.token_urlsafe(16) for _ in groups]
        # A running batch's photos go on being cut out; a paused one's wait, idle, until queued
        mode = "active" if batch["mode"] == "active" else "manual"
        moved: list[tuple[Path, Path]] = []
        try:
            for new_id, group in zip(new_ids, groups):  # files first: on any failure they go back
                (self.root / new_id).mkdir(parents=True)
                for photo_id in group["photo_ids"]:
                    for path in (self.root / batch_id).glob(f"{photo_id}*"):
                        os.rename(path, self.root / new_id / path.name)
                        moved.append((path, self.root / new_id / path.name))
            now = time.time()
            with self._tx() as db:
                exports = self._all("SELECT id FROM exports WHERE batch_id = ? AND status != 'waiting'", batch_id)
                for new_id, group in zip(new_ids, groups):
                    db.execute("INSERT INTO batches (id, owner, kind, model, look, marketplaces, mode, created,"
                               " last_activity, last_claim, title) VALUES (?, ?, 'single', ?, ?, ?, ?, ?, ?, 0, ?)",
                               (new_id, owner, batch["model"], batch["look"], batch["marketplaces"], mode,
                                now, now, group["sku"]))
                    for position, photo_id in enumerate(group["photo_ids"]):
                        db.execute("UPDATE photos SET batch_id = ?, item_id = NULL, position = ?,"
                                   " state = CASE WHEN state = 'waiting' AND ? THEN 'idle' ELSE state END WHERE id = ?",
                                   (new_id, position, mode != "active", photo_id))
                        db.execute("INSERT INTO removed_photos VALUES (?, ?, ?)",
                                   (photo_id, batch_id, self._bump(batch_id, seller=True)))
                    if group["id"] is not None:
                        db.execute("UPDATE listings SET batch_id = ?, key = 'item' WHERE batch_id = ? AND key = ?",
                                   (new_id, batch_id, group["id"]))
                        db.execute("DELETE FROM items WHERE id = ?", (group["id"],))
                db.execute("UPDATE batches SET grouping_revision = grouping_revision + 1 WHERE id = ?", (batch_id,))
                # Finished and half-built ZIPs contain them. Waiting ones will skip them.
                db.execute("DELETE FROM exports WHERE batch_id = ? AND status != 'waiting'", (batch_id,))
        except BaseException:
            for old, new in reversed(moved):
                os.rename(new, old)
            for new_id in new_ids:
                self._delete_folder(self.root / new_id)
            raise
        for export in exports:
            self._path(batch_id, f"export-{export['id']}.zip").unlink(missing_ok=True)
        return new_ids

    def restore_item(self, owner: str, item_id: str) -> dict:
        self.restore(owner, item_id)
        return self.item_info(owner, item_id)

    # --- moving photos between items ("folders" in the app). A photo is in one item at a time; its files move
    # with it (root/<item>/), its listing, collages and text read don't change. Undo with move_photos_back.

    def move_photos(self, owner: str, item_id: Optional[str], photo_ids: list[str], base_revision: Optional[int] = None,
                    title: Optional[str] = None) -> dict:
        """The photos, from whatever items they are in, go to the end of this item in the order given, their shots
        cleared. Without item_id they become a new item (title), its first photo the main one. An item left without
        photos is deleted with undo (delete_later). Returns {"item": item_info, "from": what Undo needs}."""
        if not photo_ids or len(set(photo_ids)) != len(photo_ids) or len(photo_ids) > MAX_MOVE:
            raise ApiError(422, "invalid_items", f"List each photo once, at most {MAX_MOVE}.")
        with self._lock:  # all of it: no job starts on these photos and no cleanup runs meanwhile
            if item_id is not None:
                target = self._item(owner, item_id)
                if target["item_revision"] != base_revision:
                    raise ApiError(409, "edit_conflict", "This item was changed somewhere else. Load it again.")
            photos = [self._movable_photo(owner, photo_id) for photo_id in photo_ids]
            if item_id is not None and any(p["batch_id"] == item_id for p in photos):
                raise ApiError(422, "invalid_items", "A photo is in this item already.")
            self._check_not_busy(photos)
            sources = list(dict.fromkeys(p["batch_id"] for p in photos))
            new_id = item_id or secrets.token_urlsafe(16)  # a new item's folder is made by the first rename
            mains = {b: self._main_id(b) for b in [*sources, new_id]}
            done = self._move_files([(p, new_id) for p in photos])
            try:
                with self._tx() as db:
                    if item_id is None:
                        self._new_batch(db, owner, "single", (title or "").strip()[:200] or None, new_id)
                    self._place(db, photos, new_id, self._next_position(new_id))
                    self._bump(new_id, seller=True)
                    moved_from, emptied = [], []
                    for source in sources:
                        self._bump(source, seller=True)
                        revision = self._one("SELECT item_revision FROM batches WHERE id = ?", source)["item_revision"]
                        empty = not self._item_photos(source)
                        if empty:
                            self._mark_deleting(db, source)
                            emptied.append(source)
                        moved_from.append({
                            "item_id": source, "item_revision": revision, "emptied": empty,
                            "photos": [{"id": p["id"], "position": p["position"], "shot_id": p["shot_id"],
                                        "shot_index": p["shot_index"]} for p in photos if p["batch_id"] == source]})
                    db.execute("DELETE FROM file_moves")
            except BaseException:
                self._put_back(done)
                if item_id is None:
                    try:
                        (self.root / new_id).rmdir()  # empty again; otherwise cleanup_expired removes it
                    except OSError:
                        pass
                raise
            self._after_move(owner, mains, emptied)
            return {"item": self.item_info(owner, new_id), "from": moved_from}

    def move_photos_back(self, owner: str, item_id: str, moved_from: list[dict], base_revision: int) -> dict:
        """Undo of move_photos: each photo back in its item at its place with its shot, an item emptied by the move
        restored. Refused (409) if any of the items changed since, or the photos aren't all here. All or nothing.
        An item move_photos made, left without photos, is deleted with undo. Returns {"item": this item's info or
        None if it was deleted, "items": the items the photos went back to}."""
        listed = [p["id"] for entry in moved_from for p in entry["photos"]]
        sources = [entry["item_id"] for entry in moved_from]
        if not listed or len(set(listed)) != len(listed) or len(set(sources)) != len(sources) or len(listed) > MAX_MOVE:
            raise ApiError(422, "invalid_items", "List each item and photo once.")
        for entry in moved_from:
            for p in entry["photos"]:
                if p["shot_id"] is not None:
                    _check_shot(p["shot_id"], p["shot_index"])
        with self._lock:
            target = self._item(owner, item_id)
            if target["item_revision"] != base_revision:
                raise ApiError(409, "edit_conflict", "This item was changed since. It can't be undone.")
            photos = {}
            for photo_id in listed:
                row = self._movable_photo(owner, photo_id)
                if row["batch_id"] != item_id:
                    raise ApiError(409, "undo_unavailable", "These photos were moved again since.")
                photos[photo_id] = row
            now, restoring = time.time(), []
            for entry in moved_from:
                source = self._one("SELECT b.*, d.until FROM batches b LEFT JOIN deleting d ON d.batch_id = b.id"
                                   " WHERE b.id = ? AND b.owner = ? AND b.kind = 'single'", entry["item_id"], owner)
                if source is None or source["id"] == item_id:
                    raise ApiError(409, "undo_unavailable", "An item they came from is gone.")
                if source["item_revision"] != entry["item_revision"]:
                    raise ApiError(409, "edit_conflict", "An item they came from was changed since. It can't be undone.")
                if source["until"] is not None:
                    if not entry["emptied"] or source["until"] < now:  # deleted since, or being deleted for good
                        raise ApiError(409, "undo_unavailable", "An item they came from was deleted.")
                    restoring.append(source["id"])
                taken = {r["position"] for r in self._all("SELECT position FROM photos WHERE batch_id = ?", source["id"])}
                wanted = [p["position"] for p in entry["photos"]]
                if len(set(wanted)) != len(wanted) or taken & set(wanted):
                    raise ApiError(409, "undo_unavailable", "An item they came from was changed since.")
            self._check_not_busy(list(photos.values()))
            mains = {b: self._main_id(b) for b in [item_id, *sources]}
            done = self._move_files([(photos[p["id"]], entry["item_id"]) for entry in moved_from for p in entry["photos"]])
            try:
                with self._tx() as db:
                    for entry in moved_from:
                        for p in entry["photos"]:
                            self._place(db, [photos[p["id"]]], entry["item_id"], p["position"],
                                        (p["shot_id"], p["shot_index"] if p["shot_id"] else None))
                        if entry["item_id"] in restoring:
                            db.execute("DELETE FROM deleting WHERE batch_id = ?", (entry["item_id"],))
                        self._bump(entry["item_id"], seller=True)
                    self._bump(item_id, seller=True)
                    emptied = [] if self._item_photos(item_id) else [item_id]
                    for empty in emptied:
                        self._mark_deleting(db, empty)
                    db.execute("DELETE FROM file_moves")
            except BaseException:
                self._put_back(done)
                raise
            self._after_move(owner, mains, emptied)
            return {"item": None if emptied else self.item_info(owner, item_id),
                    "items": [self.item_info(owner, source) for source in sources]}

    def _movable_photo(self, owner: str, photo_id: str) -> sqlite3.Row:
        """A photo of a shown item of this owner (also one being deleted: _check_not_busy refuses it), or 404."""
        row = self._one("SELECT p.*, b.mode FROM photos p JOIN batches b ON b.id = p.batch_id"
                        f" WHERE p.id = ? AND b.owner = ? AND b.kind = 'single' AND {_SHOWN}", photo_id, owner)
        if row is None:
            raise not_found("Image")
        return row

    def _check_not_busy(self, photos: list[sqlite3.Row]) -> None:
        """409 busy if any photo is being cut out (claimed by the worker), having its text read, in an export being
        made, being deleted (with undo), or held (an edit, tap or edge job, or an upload still running: hold()). One
        only queued for its cutout moves with its place in the queue (_place): claim() looks its path up when it
        takes it, under the lock, so the job follows the photo."""
        ids = {p["id"] for p in photos}
        marks = ",".join("?" * len(ids))
        if (any(p["state"] == "working" for p in photos) or ids & self.text_cancelled or self._held(ids)
                or self._one(f"SELECT 1 FROM text_reads WHERE state IN ('queued', 'working') AND photo_id IN ({marks})",
                             *ids)
                or self._one(f"SELECT 1 FROM deleting_photos WHERE photo_id IN ({marks})", *ids)
                or any(self._one("SELECT 1 FROM exports WHERE status IN ('waiting', 'working') AND instr(plan, ?) > 0",
                                 json.dumps(photo_id)) for photo_id in ids)):
            raise ApiError(409, "busy", "A photo is being worked on. Try again in a moment.")

    def _main_id(self, item_id: str) -> Optional[str]:
        photos = self._item_photos(item_id)
        return photos[0]["id"] if photos else None

    def _next_position(self, item_id: str) -> int:
        return self._one("SELECT COALESCE(MAX(position), -1) + 1 p FROM photos WHERE batch_id = ?", item_id)["p"]

    def _place(self, db: sqlite3.Connection, photos: list[sqlite3.Row], item_id: str, position: int,
               shot: tuple[Optional[str], Optional[int]] = (None, None)) -> None:
        """Record photos in an item from this position on. A photo queued for its cutout stays queued: the item it
        joins is queued as queue_cutout() does, with the model it was queued with. Any other "waiting" photo becomes
        "idle" (in an item "waiting" is idle unless the item is queued); client_key, unused for items, stays unique."""
        revision = self._bump(item_id)
        keys = {r["client_key"] for r in self._all("SELECT client_key FROM photos WHERE batch_id = ?", item_id)}
        queued_model: Optional[str] = None
        queued = False
        for offset, photo in enumerate(photos):
            key = photo["client_key"] if photo["client_key"] not in keys else secrets.token_urlsafe(8)
            keys.add(key)
            source = self._one("SELECT mode, model FROM batches WHERE id = ?", photo["batch_id"])
            keep = photo["state"] == "waiting" and source is not None and source["mode"] == "active"
            if keep:
                queued, queued_model = True, queued_model or source["model"]
            state = "waiting" if keep else "idle" if photo["state"] == "waiting" else photo["state"]
            db.execute("UPDATE photos SET batch_id = ?, position = ?, shot_id = ?, shot_index = ?, client_key = ?,"
                       " item_id = NULL, state = ?, revision = ? WHERE id = ?",
                       (item_id, position + offset, *shot, key, state, revision, photo["id"]))
        if queued:
            db.execute("UPDATE batches SET mode = 'active', model = COALESCE(?, model), last_claim = ? WHERE id = ?",
                       (queued_model, time.time(), item_id))
        # A source left with nothing queued is no longer queued, as cancel_cutout() leaves it
        for source_id in {p["batch_id"] for p in photos if p["state"] == "waiting"} - {item_id}:
            if not self._one("SELECT 1 FROM photos WHERE batch_id = ? AND state IN ('waiting', 'working')", source_id):
                db.execute("UPDATE batches SET mode = 'manual' WHERE id = ? AND mode = 'active'", (source_id,))

    def _after_move(self, owner: str, mains: dict[str, Optional[str]], emptied: list[str]) -> None:
        """An item whose main photo changed gets the new one's cutout; emptied items go now if there is no undo."""
        for item_id, main in mains.items():
            if item_id not in emptied and self._main_id(item_id) != main:
                self._cut_main(owner, item_id)
        if emptied and UNDO_DELETE_SECONDS <= 0:
            self.purge_deleted(everything=True)

    # --- text on labels and screens (text_read.py)

    @property
    def text_secret(self) -> bytes:
        if not hasattr(self, "_text_secret"):
            from backend.services.text_read import install_secret

            self._text_secret = install_secret(self.root)
        return self._text_secret

    def _text_source(self, photo: sqlite3.Row) -> tuple[Path, str]:
        path = self._path(photo["batch_id"], self._file_name(photo, "original"))
        st = path.stat()
        return path, f"{st.st_size}:{st.st_mtime_ns}"

    def _drop_text_read(self, db: sqlite3.Connection, photo_id: str) -> None:
        """A retake: the old photo's boxes and serial hashes never stand for the new one (the source stamp alone
        could match on a coarse clock), and a read of it still running stops. A fresh read runs when idle."""
        row = self._one("SELECT state FROM text_reads WHERE photo_id = ?", photo_id)
        if row is not None and row["state"] == "working":
            self.text_cancelled.add(photo_id)
        db.execute("DELETE FROM text_reads WHERE photo_id = ?", (photo_id,))

    def text_info(self, owner: str, photo_id: str, batch_id: Optional[str] = None) -> dict:
        """status: none (not read yet: read when the server is idle), queued, running, done, failed, or
        unavailable (no OCR on this server)."""
        from backend.services import text_read

        photo = self._editable(owner, photo_id, batch_id)
        row = self._one("SELECT * FROM text_reads WHERE photo_id = ?", photo_id)
        empty = {"brand": None, "model": None, "cover": [], "screen": [], "summary": None, "unread": []}
        if not text_read.available():
            return {"status": "unavailable", **empty}
        if row is None or row["source"] != self._text_source(photo)[1]:
            return {"status": "none", **empty}
        state = {"queued": "queued", "working": "running"}.get(row["state"], row["state"])
        timing = {"estimate_seconds": self._text_estimate(row)} if state in ("queued", "running") else {}
        return {"status": state, **empty, **(json.loads(row["result"]) if row["result"] else {}),
                "error": row["error"], **timing}

    def _text_estimate(self, row: sqlite3.Row) -> int:
        """Seconds until this read is done, from now: the read running, the seller's reads ahead in line, then its
        own. Cutouts asked for meanwhile go first, so it can take longer (the app says so)."""
        from backend.services import text_read

        now = time.time()

        def left(r: sqlite3.Row) -> float:  # of a running read; `updated` is when it started
            return max(1.0, text_read.expected_seconds(r["requested"] is not None) - (now - r["updated"]))
        if row["state"] == "working":
            return round(left(row))
        running = self._all("SELECT requested, updated FROM text_reads WHERE state = 'working'")
        ahead = self._one("SELECT COUNT(*) n FROM text_reads WHERE state = 'queued' AND requested < ?",
                          row["requested"])["n"]
        return round(sum(left(r) for r in running) + (ahead + 1) * text_read.expected_seconds(True))

    def cancel_text(self, owner: str, photo_id: str, batch_id: Optional[str] = None) -> dict:
        """The seller's Cancel: a read in line is taken out; one running stops within a moment
        (batch_work.process_next_text). Either way nothing of it is kept: the photo is as if never read."""
        with self._tx() as db:
            self._editable(owner, photo_id, batch_id)
            row = self._one("SELECT state FROM text_reads WHERE photo_id = ?", photo_id)
            if row is not None and row["state"] in ("queued", "working"):
                if row["state"] == "working":
                    self.text_cancelled.add(photo_id)
                db.execute("DELETE FROM text_reads WHERE photo_id = ?", (photo_id,))
        return self.text_info(owner, photo_id, batch_id)

    def request_text(self, owner: str, photo_id: str, batch_id: Optional[str] = None, screen: bool = False) -> dict:
        """The seller asked ("Hide serials", "Hide screen"): first in line, with the turned reads."""
        from backend.services import text_read

        if not text_read.available():
            raise ApiError(503, "text_unavailable", "Reading text isn't set up on this server.")
        with self._tx() as db:
            photo = self._editable(owner, photo_id, batch_id)
            db.execute("INSERT INTO text_reads (photo_id, source, state, requested, screen, updated)"
                       " VALUES (?, ?, 'queued', ?, ?, ?) ON CONFLICT (photo_id) DO UPDATE SET source = excluded.source,"
                       " state = 'queued', requested = excluded.requested, screen = excluded.screen, result = NULL,"
                       " hashes = NULL, error = NULL, updated = excluded.updated",
                       (photo_id, self._text_source(photo)[1], time.time(), int(screen), time.time()))
        return self.text_info(owner, photo_id, batch_id)

    def claim_text(self, idle: bool) -> Optional[tuple[str, Path, str, bool, bool]]:
        """The next photo to read: (photo id, original, source stamp, screen, asked). A seller's request first; with
        idle, then the newest photo never read (or retaken since)."""
        with self._tx() as db:
            row = self._one("SELECT t.photo_id, t.screen FROM text_reads t JOIN photos p ON p.id = t.photo_id"
                            f" JOIN batches b ON b.id = p.batch_id WHERE t.state = 'queued' AND {_SHOWN}"
                            " ORDER BY t.requested LIMIT 1")
            asked = row is not None
            candidates = [row["photo_id"]] if row else []
            screen = bool(row["screen"]) if row else False
            if not asked and idle:
                candidates = [r["id"] for r in self._all(
                    "SELECT p.id FROM photos p JOIN batches b ON b.id = p.batch_id"
                    " LEFT JOIN text_reads t ON t.photo_id = p.id"
                    f" WHERE b.kind IN ('single', 'batch') AND {_SHOWN} AND (t.state IS NULL OR t.state IN ('done', 'failed'))"
                    " ORDER BY b.last_activity DESC, p.position LIMIT 50")]
            for photo_id in candidates:
                photo = self._one("SELECT * FROM photos WHERE id = ?", photo_id)
                try:
                    path, source = self._text_source(photo)
                except FileNotFoundError:
                    continue
                done = self._one("SELECT source, state FROM text_reads WHERE photo_id = ?", photo_id)
                if not asked and done is not None and done["source"] == source:
                    continue  # read already, and not retaken since
                db.execute("INSERT INTO text_reads (photo_id, source, state, screen, updated) VALUES (?, ?, 'working', ?, ?)"
                           " ON CONFLICT (photo_id) DO UPDATE SET source = excluded.source, state = 'working',"
                           " updated = excluded.updated", (photo_id, source, int(screen), time.time()))
                return photo_id, path, source, screen, asked
        return None

    def finish_text(self, photo_id: str, source: str, result: Optional[dict], hashes: list[str],
                    error: Optional[str] = None) -> None:
        with self._tx() as db:
            db.execute("UPDATE text_reads SET state = ?, result = ?, hashes = ?, error = ?, updated = ?, requested = NULL"
                       " WHERE photo_id = ? AND source = ? AND state = 'working'",
                       ("failed" if error else "done", json.dumps(result) if result is not None else None,
                        json.dumps(hashes), error, time.time(), photo_id, source))

    def release_text(self, photo_id: str, asked: bool) -> None:
        """Not enough memory just now: back in line as it was."""
        with self._tx() as db:
            if asked:
                db.execute("UPDATE text_reads SET state = 'queued' WHERE photo_id = ?", (photo_id,))
            else:
                db.execute("DELETE FROM text_reads WHERE photo_id = ? AND state = 'working'", (photo_id,))

    # --- exports

    def create_export(self, owner: str, batch_id: str, settings: dict) -> dict:
        """The plan is a snapshot: cutout files never change, so later edits cannot mix in."""
        with self._tx() as db:
            batch = self.batch(owner, batch_id)
            files, skipped, warnings = [], [], []
            photos = self._all("SELECT * FROM photos WHERE batch_id = ? ORDER BY position", batch_id)
            names = self._zip_names(self._batch(owner, batch_id), photos)
            for p in photos:
                if p["state"] == "done":
                    entry = {"photo_id": p["id"], "name": names[p["id"]], "file": self._file_name(p, "cutout")}
                    try:
                        entry["edit"] = self._export_edit(owner, batch_id, p["id"])
                    except ApiError:
                        skipped.append({"photo_id": p["id"], "reason": "edit_not_drawn"})
                        continue
                    if entry["edit"] and settings.get("safe"):
                        entry["edit"]["state"] = rules.ebay_safe(entry["edit"]["state"])
                        entry["name"] += "-ebay"
                    if entry["edit"] and settings["marketplaces"][0] == "amazon":
                        warnings += amazon_warnings(p["id"], entry["edit"]["state"])
                    if entry["edit"] and settings["marketplaces"][0] != "amazon":  # Amazon has its own above
                        warnings += [{"photo_id": p["id"], "code": w["rule"], "count": w["count"]}
                                     for w in rules.warnings(entry["edit"]["state"], settings["marketplaces"][0])]
                    files.append(entry)
                else:
                    reason = "failed" if p["state"] == "failed" else "not_processed"
                    skipped.append({"photo_id": p["id"], "reason": reason})
            if not files:
                undrawn = any(s["reason"] == "edit_not_drawn" for s in skipped)
                raise ApiError(409, "nothing_to_export", "The server can't draw the edits of these photos. Save them "
                               "one at a time from the editor." if undrawn else "No photos are ready yet.")
            self._check_disk()
            export_id = secrets.token_urlsafe(16)
            plan = {**settings, "look": batch["look"], "files": files, "warnings": warnings}
            db.execute("INSERT INTO exports (id, batch_id, plan, skipped, total, created) VALUES (?, ?, ?, ?, ?, ?)",
                       (export_id, batch_id, json.dumps(plan), json.dumps(skipped), len(files), time.time()))
            self._bump(batch_id)
        return self.export(owner, batch_id, export_id)

    def _export_edit(self, owner: str, batch_id: str, photo_id: str) -> Optional[dict]:
        """The saved edit and its files, or None if the photo has no edit."""
        saved = json.loads(self._edit(photo_id)[1])
        if saved is None:
            return None
        state = read_edit_state(saved)
        check_texts(state.texts)
        sources = self.edit_sources(owner, photo_id, state, batch_id)
        return {"state": saved, "sources": [str(p.relative_to(self.root)) if p else None for p in
                                            (sources.photo, sources.original, sources.background)]}

    def _check_disk(self, incoming: int = 0) -> None:
        if shutil.disk_usage(self.root).free - incoming < MIN_FREE_BYTES:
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
        counts = {reason: 0 for reason in ("failed", "not_processed", "left_out", "edit_not_drawn")}
        for s in skipped:
            counts[s["reason"]] += 1
        ready = row["status"] == "done"
        url = f"/api/batches/{batch_id}/exports/{export_id}/download"
        return {
            "id": export_id, "status": row["status"], "done": row["done"], "total": row["total"],
            "download_url": url if ready else None, "expires_at": _iso(row["created"] + EXPORT_RETENTION),
            "skipped_counts": counts, "skipped": skipped, "warnings": json.loads(row["plan"])["warnings"],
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

    def add_skipped(self, export_id: str, photo_id: str, reason: str) -> None:
        with self._tx() as db:
            row = self._one("SELECT skipped FROM exports WHERE id = ?", export_id)
            if row is not None:
                skipped = [*json.loads(row["skipped"]), {"photo_id": photo_id, "reason": reason}]
                db.execute("UPDATE exports SET skipped = ?, total = total - 1 WHERE id = ?",
                           (json.dumps(skipped), export_id))

    def finish_export(self, export_id: str, ok: bool, stored_bytes: int = 0) -> bool:
        """Returns False if the export was deleted while it was being built."""
        with self._tx() as db:
            return db.execute("UPDATE exports SET status = ?, stored_bytes = ? WHERE id = ?",
                       ("done" if ok else "failed", stored_bytes, export_id)).rowcount == 1

    # --- expiry

    def held_until(self, batch_id: str) -> float:
        """Until when saved collages keep this batch's photos (0 if none uses them)."""
        last = self._one(_HELD.format(batch="?"), batch_id)[0]
        return last + COLLAGE_RETENTION if last else 0

    def cleanup_expired(self) -> None:
        now = time.time()
        for row in self._all("SELECT r.*, p.batch_id FROM revisions r JOIN photos p ON p.id = r.photo_id"
                             " WHERE r.name = ?", REPLACED):
            try:
                until = json.loads(self._path(row["batch_id"], row["file"]).read_text())["until"]
            except (OSError, ValueError, KeyError):
                until = 0
            if until < now:  # Undo for a retake is over
                with self._tx() as db:
                    self._drop_replaced(db, [row])
                self._delete_replaced_files(row["batch_id"], [row])
        for row in self._all("SELECT id, batch_id FROM exports WHERE created < ? AND status != 'working'",
                             now - EXPORT_RETENTION):
            for old in (self.root / row["batch_id"]).glob(f"export-{row['id']}.*"):  # ZIPs and collage files
                old.unlink(missing_ok=True)
            with self._tx() as db:
                db.execute("DELETE FROM exports WHERE id = ?", (row["id"],))
        expired = ("SELECT id FROM batches b WHERE (kind = 'background' AND last_activity < ? OR kind = 'single'"
                   " AND last_activity < ? AND NOT EXISTS (SELECT 1 FROM photos WHERE batch_id = b.id"
                   " AND (state = 'working' OR state = 'waiting' AND b.mode = 'active')))"
                   f" AND COALESCE(({_HELD.format(batch='b.id')}), 0) < ?")
        limits = (now - UNFINISHED_RETENTION, now - SINGLE_RETENTION, now - COLLAGE_RETENTION)
        for row in self._all(expired, *limits):
            with self._lock:  # checked again: photos may have been moved into it since (move_photos)
                if self._one(expired + " AND b.id = ?", *limits, row["id"]):
                    self._delete_batch(row["id"])
        for row in self._all("SELECT id, owner, last_activity FROM batches WHERE kind = 'batch' AND last_activity < ?",
                             now - FINISHED_RETENTION):
            finished = self.batch(row["owner"], row["id"])["status"] in ("done", "cancelled")
            if self.held_until(row["id"]) > now:
                continue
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


def safe_name(text: str) -> str:
    """Usable as a file name on any computer. Empty if nothing usable is left."""
    return re.sub(r"[^\w.-]+", "-", text).strip("-.")[:80]


def preview_path(path: Path) -> Path:
    """Where the smaller copy of an image is kept. It is made when first asked for."""
    return path.with_name(path.stem + "-preview.webp")


def medium_path(path: Path) -> Path:
    """Its 640 px copy, for tiles on a sharp phone: made when first asked for."""
    return path.with_name(path.stem + "-medium.webp")


def drop_previews(path: Path) -> None:
    """The copies made when asked for (not the thumbnail, which a caller remakes)."""
    preview_path(path).unlink(missing_ok=True)
    medium_path(path).unlink(missing_ok=True)


def thumb_path(path: Path) -> Path:
    """Where its thumbnail is kept: made at upload for an original and with a cutout, otherwise when asked for."""
    return path.with_name(path.stem + "-thumb.webp")


def drop_small_copies(path: Path) -> None:
    """After the file at `path` changed: its preview and thumbnail are made again when asked for."""
    drop_previews(path)
    thumb_path(path).unlink(missing_ok=True)


def _keep_look(state: Optional[dict]) -> tuple[Optional[dict], int]:
    """The saved edit for a retaken photo: its look stays; what fitted the old pixels goes. Returns it and the
    number of covers dropped, which the app mentions, as they may have hidden private details."""
    if not state:
        return state, 0
    state = json.loads(json.dumps(state))
    dropped = len(state.get("covers") or [])
    for key in ("orient", "crop"):
        state.pop(key, None)
    state["brush"] = []
    if "covers" in state:
        state["covers"] = []  # version 2 stays 2, so an older app still can't open it and save over it
    source = state.get("source") or {}
    state["source"] = {"removeBackground": bool(source.get("removeBackground", True))}
    if (state.get("subject") or {}).get("mode") == "manual":
        state["subject"] = {"mode": "fit"}  # a dragged position fitted the old photo; fit's own padding
    return state, dropped


BOX_FAILED = "The box could not be used, so the whole photo's cutout is shown. Try the box again."


def _cutout_changed() -> ApiError:
    return ApiError(409, "cutout_changed", "This photo's cutout was changed somewhere else. Load it again.")


def _size(boxed: Optional[boxes.Boxed]) -> int:
    return len(boxed.data) + len(boxed.thumb) if boxed else 0


def _applied(row: sqlite3.Row) -> Optional[boxes.Box]:
    """The box this version was drawn with: none when that failed."""
    return None if row["failed"] else _box_of(row)


def _box_of(row: sqlite3.Row) -> Optional[boxes.Box]:
    return boxes.Box(row["x"], row["y"], row["w"], row["h"]) if row["x"] is not None else None


def _new_file_name(photo_id: str) -> str:
    """Never reused, so a file does not change once it is written."""
    return f"{photo_id}-{secrets.token_hex(4)}.png"


def _sync_folder(folder: Path) -> None:
    """Make renames in a folder durable. Not possible on every system (Windows): skipped there."""
    try:
        fd = os.open(folder, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def _thumb_name(file: str) -> str:
    return file.removesuffix(".png") + "-thumb.webp"


def amazon_warnings(photo_id: str, state: dict) -> list[dict]:
    """What Amazon's rules for main images change or forbid."""
    warnings = []
    background = state.get("background") or {}
    if background.get("kind", "transparent") != "transparent" and background.get("color", "").lower() != "#ffffff":
        warnings.append({"photo_id": photo_id, "code": "background_made_white"})
    if state.get("texts"):
        warnings.append({"photo_id": photo_id, "code": "text_not_allowed"})
    return warnings


def _in_progress(image: sqlite3.Row) -> bool:
    return image["state"] == "working" or (image["state"] == "waiting" and image["mode"] == "active")


def _error_json(code: Optional[str]) -> Optional[dict]:
    return {"code": code, "message": MESSAGES[code], "retryable": code in RETRYABLE} if code else None


NOT_MEASURED = -1.0  # a correction of a cutout made before edge_contact


def _edges(original: Path, cutout: bytes, upload_bytes: Optional[int], contact: Optional[float] = None) -> Optional[str]:
    """The edge check ("Check the edges") of a new cutout against its photo. A hint only: never stops a save.
    contact: the edge_contact of the cutout it corrects (a tap, the edge brush); without, this cutout's is measured.
    upload_bytes tells which photo it was measured on, the one before a retake or after."""
    try:
        import numpy as np
        from PIL import Image

        from backend.services.edge_check import edge_check, edge_contact
        from backend.services.image_io import load_image

        with load_image(original) as photo, load_image(io.BytesIO(cutout)) as cut:
            rgb = np.asarray(photo.convert("RGB"))
            alpha = cut.getchannel("A") if "A" in cut.getbands() else Image.new("L", cut.size, 255)
            if alpha.size != photo.size:
                alpha = alpha.resize(photo.size, Image.Resampling.BILINEAR)
            mask = np.asarray(alpha)
            return json.dumps({**edge_check(rgb, mask), "edge_contact": edge_contact(mask) if contact is None else contact,
                               "contact_of": upload_bytes}, separators=(",", ":"))
    except Exception:
        logger.exception("Edge check of %s failed", original.name)
        return None


def _edges_json(text: Optional[str], revision: Optional[int]) -> dict:
    """edge_check, with the cutout revision it belongs to (the same number as version_revisions["nobg"]), and
    edge_contact, the first cutout's; both null without a cutout, the second also for one from before it."""
    check = json.loads(text) if text else None
    contact = _contact_json(check or {})
    shown = {k: v for k, v in (check or {}).items() if k not in ("edge_contact", "contact_of")}
    return {"edge_check": {**shown, "revision": revision} if check else None, "edge_contact": contact}


def _contact_json(check: dict) -> Optional[float]:
    contact = check.get("edge_contact", NOT_MEASURED)
    return None if contact == NOT_MEASURED else contact


def _review_json(photo: sqlite3.Row) -> dict:
    """needs_review is null if the cutout was never checked, and empty if nothing looked doubtful."""
    codes = photo["needs_review"]
    return {"needs_review": json.loads(codes) if codes else None, "doubt": photo["doubt"]}


def _check_shot(shot_id: str, shot_index: Optional[int]) -> None:
    if not SHOT_ID.fullmatch(shot_id) or not (shot_index is None or 0 <= shot_index < 100):
        raise ApiError(422, "invalid_shot", "That isn't a shot of the shot list.")


def _last_use(image: sqlite3.Row, used: bool) -> float:
    """As _image() records it: using a photo moves its last use to now, at most once a minute."""
    return time.time() if used and image["last_activity"] < time.time() - 60 else image["last_activity"]


def _progress_json(p: sqlite3.Row, queued: bool, ahead: int, has_cutout: bool) -> Optional[dict]:
    """Where the cutout is, in real steps: queued, finding (the model), edges (the colour clean-up), done or
    failed. None if no cutout was asked for."""
    state = p["state"]
    if state == "working":
        stage = p["stage"] or "finding"
    elif state == "waiting":
        stage = "queued" if queued else None
    elif state == "failed":
        stage = "failed"
    else:
        stage = "done" if has_cutout else None
    if stage is None:
        return None
    return {"stage": stage, "queue_ahead": ahead if stage == "queued" else 0,
            "started_at": _iso(p["started"]) if p["started"] and stage != "queued" else None,
            "stage_started_at": _iso(p["stage_started"]) if stage in ("finding", "edges") and p["stage_started"]
            else None,
            "finished_at": _iso(p["finished"]) if stage == "done" and p["finished"] else None}


def _guess_json(p: sqlite3.Row) -> dict:
    guess = p["guess"]
    if guess is None:
        return {"guess": None, "guess_state": "pending"}
    if guess == "none":
        return {"guess": None, "guess_state": "none"}
    return {"guess": json.loads(guess), "guess_state": "done"}


def _photo_json(p: sqlite3.Row, ahead: Optional[int] = None, active: bool = False) -> dict:
    url = f"/api/batches/{p['batch_id']}/photos/{p['id']}"
    cutout = p["cutout"]
    return {
        **{k: p[k] for k in ("id", "client_key", "name", "relative_path", "position", "item_id", "taken_at",
                             "width", "height", "state", "review")},
        "error": _error_json(p["error"]),
        "thumb_url": f"{url}/thumb",
        "original_url": f"{url}/original",
        "cutout_thumb_url": f"{url}/cutout-thumb?v={cutout}" if cutout else None,
        "cutout_url": f"{url}/cutout?v={cutout}" if cutout else None,
        "version_revisions": {"nobg": cutout} if cutout else {},
        "edit_revision": p["edit_revision"],
        **_review_json(p),
        **_edges_json(p["edge_check"] if "edge_check" in p.keys() else None, cutout),
        "progress": _progress_json(p, active and p["state"] == "waiting", ahead or 0, cutout is not None),
        **_guess_json(p),
    }


_library: Optional[Library] = None


def get_library() -> Library:
    global _library
    if _library is None:
        from backend.services.image_store import UPLOAD_DIR

        _library = Library(UPLOAD_DIR / "library")
    return _library
