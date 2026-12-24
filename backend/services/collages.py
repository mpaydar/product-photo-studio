"""Saved collages. Each keeps its own copy of every photo it uses, so editing, deleting or expiring a photo
never changes a finished collage. Copies are hard links while the photo exists, so they take no space.

A collage is a row in `batches` with kind "collage" (for its owner, folder and expiry) plus its state in
`collages`. `collage_files` lists its copies: number 0 is a photo's original, others are revision numbers.
"""
import json
import secrets
import sqlite3
import time
from pathlib import Path
from typing import Optional

from backend.errors import ApiError
from backend.services.edit_state import Picture
from backend.services import library as library_module
from backend.services import rules
from backend.services.library import Library, _iso, copy_file, drop_small_copies, not_found
from backend.services.picture_state import PictureState, read_picture_state
from backend.services.render import Sources

COLLAGE_RETENTION = library_module.COLLAGE_RETENTION
UNUSED_COPY_RETENTION = 86400  # so that undo can bring a removed photo back
MAX_STATE_BYTES = 512 * 1024


class Collages:
    def __init__(self, library: Library):
        self.lib = library

    # --- reading

    def _collage(self, owner: str, collage_id: str, used: bool = True) -> sqlite3.Row:
        row = self.lib._one("SELECT c.*, b.last_activity, b.created FROM collages c JOIN batches b ON b.id = c.id"
                            f" WHERE c.id = ? AND b.owner = ? AND b.kind = 'collage' AND {library_module._SHOWN}",
                            collage_id, owner)
        if row is None:
            raise not_found("Collage")
        if used and row["last_activity"] < time.time() - 60:
            with self.lib._tx() as db:
                db.execute("UPDATE batches SET last_activity = ? WHERE id = ?", (time.time(), collage_id))
            return self._collage(owner, collage_id, used=False)  # with its new expires_at
        return row

    def _json(self, row: sqlite3.Row) -> dict:
        return {"id": row["id"], "revision": row["revision"], "title": row["title"],
                "updated_at": _iso(row["updated"]), "expires_at": _iso(row["last_activity"] + COLLAGE_RETENTION)}

    def list_for(self, owner: str) -> list[dict]:
        rows = self.lib._all("SELECT c.*, b.last_activity FROM collages c JOIN batches b ON b.id = c.id"
                             f" WHERE b.owner = ? AND {library_module._SHOWN} ORDER BY c.updated DESC", owner)
        return [self._json(row) for row in rows]

    def get(self, owner: str, collage_id: str) -> dict:
        row = self._collage(owner, collage_id)
        state = json.loads(row["state"])
        return {**self._json(row), "state": state, "layers": self._layer_news(owner, collage_id, state),
                "layers_covers_outdated": self.covers_outdated(owner, state),
                "layers_covers_dropped": self.covers_dropped(collage_id)}

    def covers_dropped(self, collage_id: str) -> list[str]:
        """Layers whose own covers a retake cleared, until the seller acknowledges it or the retake is undone."""
        return [r["layer_id"] for r in self.lib._all(
            "SELECT layer_id FROM collage_dropped WHERE collage_id = ? ORDER BY layer_id", collage_id)]

    def covers_outdated(self, owner: str, state: dict) -> list[str]:
        """Layers whose photo has hidden parts its copy in the collage lacks: added to the photo after the photo
        went into the collage. A layer's edit is a copy, so a file drawn from it would show what they hide."""
        outdated = []
        for layer in state.get("layers", []):
            photo = self._source_photo(owner, layer["photo"]["imageId"])
            if photo is None or not photo["edit_revision"]:
                continue
            theirs = (json.loads(self.lib._edit(photo["id"])[1]) or {}).get("covers") or []
            ours = (layer.get("edit") or {}).get("covers") or []
            if not all(_protected(cover, ours) for cover in theirs if isinstance(cover, dict)):
                outdated.append(layer["id"])
        return outdated

    def _layer_news(self, owner: str, collage_id: str, state: dict) -> dict:
        """What has changed for each layer's photo since it was added: newer edits, a finished cutout."""
        news = {}
        for layer in state.get("layers", []):
            image_id = layer["photo"]["imageId"]
            photo = self._source_photo(owner, image_id)
            cutout = self.lib._one("SELECT MAX(number) n FROM collage_files WHERE collage_id = ? AND image_id = ?"
                                   " AND name = 'nobg'", collage_id, image_id)["n"]
            news[layer["id"]] = {
                "photo_exists": photo is not None,
                "edit_revision": photo["edit_revision"] if photo is not None else None,
                "cutout_ready": cutout,
            }
        return news

    # --- saving

    def create(self, owner: str, state: dict, title: Optional[str] = None) -> dict:
        picture = self._read(state)
        self.lib._check_disk()
        now = time.time()
        collage_id = secrets.token_urlsafe(16)
        with self.lib._tx() as db:
            db.execute("INSERT INTO batches (id, owner, kind, mode, model, marketplaces, created, last_activity)"
                       " VALUES (?, ?, 'collage', 'manual', '', '[]', ?, ?)", (collage_id, owner, now, now))
            self._keep_copies(db, owner, collage_id, picture)
            db.execute("INSERT INTO collages (id, revision, state, title, updated) VALUES (?, 1, ?, ?, ?)",
                       (collage_id, _text(state), title, now))
        return self._json(self._collage(owner, collage_id))

    def save(self, owner: str, collage_id: str, state: dict, base_revision: int, title: Optional[str] = None,
             purge: Optional[list[str]] = None, ack_covers_dropped: Optional[list[str]] = None) -> dict:
        """`purge`: photos removed for good, such as one that shows something private. Their copies, previews
        and every finished file of this collage are deleted at once; there is no undo for them."""
        picture = self._read(state)
        purge = sorted(set(purge or []))
        if set(purge) & picture.image_ids():
            raise ApiError(422, "purge_in_use", "A photo to remove is still in the collage.")
        with self.lib._tx() as db:
            row = self._collage(owner, collage_id)
            if row["revision"] != base_revision:
                raise ApiError(409, "edit_conflict", "This collage was changed somewhere else. Load it again.")
            self._keep_copies(db, owner, collage_id, picture)
            # Only the seller's acknowledgement ends it (or Undo of the retake): covers added since, such as the
            # photo's own from "Hide them too", needn't hide what only the collage hid
            for layer_id in sorted(set(ack_covers_dropped or [])):
                db.execute("DELETE FROM collage_dropped WHERE collage_id = ? AND layer_id = ?", (collage_id, layer_id))
            files = []
            if purge:
                marks = ",".join("?" * len(purge))
                db.execute(f"DELETE FROM collage_files WHERE collage_id = ? AND image_id IN ({marks})",
                           (collage_id, *purge))
                # Finished files were drawn from earlier states, which had the photo; one being made is
                # discarded when it finishes (finish_export)
                for export in self.lib._all("SELECT id, plan FROM exports WHERE batch_id = ?", collage_id):
                    files.append(f"export-{export['id']}.{json.loads(export['plan'])['format']}")
                db.execute("DELETE FROM exports WHERE batch_id = ?", (collage_id,))
            db.execute("UPDATE collages SET revision = revision + 1, state = ?, title = COALESCE(?, title), updated = ?"
                       " WHERE id = ?", (_text(state), title, time.time(), collage_id))
        folder = self.lib.root / collage_id
        for image_id in purge:  # copies, their previews, and a retake's kept copy: all named after the photo
            for path in folder.glob(f"{image_id}-*"):
                path.unlink(missing_ok=True)
        for name in files:
            (folder / name).unlink(missing_ok=True)
        return self._json(self._collage(owner, collage_id))

    def delete(self, owner: str, collage_id: str) -> float:
        """Hidden at once, deleted for good after a few seconds; returns until when it can be restored."""
        self._collage(owner, collage_id, used=False)
        return self.lib.delete_later(collage_id)

    def restore(self, owner: str, collage_id: str) -> dict:
        self.lib.restore(owner, collage_id)
        return self._json(self._collage(owner, collage_id))

    def _read(self, state: dict) -> PictureState:
        if len(_text(state)) > MAX_STATE_BYTES:
            raise ApiError(413, "edit_too_large", "This collage is too large to save.")
        return read_picture_state(state)

    def _source_photo(self, owner: str, image_id: str) -> Optional[sqlite3.Row]:
        """The photo itself, single or in a batch, if it still exists and is the owner's."""
        return self.lib._one(
            "SELECT p.*, COALESCE((SELECT revision FROM edits WHERE photo_id = p.id), 0) AS edit_revision"
            " FROM photos p JOIN batches b ON b.id = p.batch_id"
            " WHERE p.id = ? AND b.owner = ? AND b.kind IN ('single', 'batch', 'background')", image_id, owner)

    def _needed(self, picture: PictureState) -> set[tuple[str, int]]:
        """(image, number) pairs the state draws from. Number 0 is the original."""
        needed = set()
        for layer in picture.layers:
            source = layer.edit.source
            needed.add((layer.photo.imageId, source.originalRevision or 0))
            needed.add((layer.photo.imageId, 0))  # kept so a cutout can be made from it again
            if source.removeBackground and source.cutoutRevision is not None:
                needed.add((layer.photo.imageId, source.cutoutRevision))
            if isinstance(layer.edit.background, Picture):
                needed.add((layer.edit.background.imageId, 0))
        if isinstance(picture.background, Picture):
            needed.add((picture.background.imageId, 0))
        return needed

    def _keep_copies(self, db: sqlite3.Connection, owner: str, collage_id: str, picture: PictureState) -> None:
        """Copy what is new, check every photo's owner, and mark copies no longer used."""
        have = {(r["image_id"], r["number"]) for r in
                db.execute("SELECT image_id, number FROM collage_files WHERE collage_id = ?", (collage_id,))}
        held = {image for image, _ in have}
        needed = self._needed(picture)
        for image_id, number in sorted(needed - have):
            photo = self._source_photo(owner, image_id)
            if photo is None:
                if image_id in held and number == 0:
                    continue
                raise not_found("Image")  # missing, or someone else's: the same answer
            source = self.lib._revision_file(photo, number or None)
            kind = "original" if number == 0 else self.lib._one(
                "SELECT name FROM revisions WHERE photo_id = ? AND number = ?", image_id, number)["name"]
            file = f"{image_id}-{number}{source.suffix}"
            copy_file(source, self.lib._path(collage_id, file))
            db.execute("INSERT INTO collage_files (collage_id, image_id, number, name, file) VALUES (?, ?, ?, ?, ?)",
                       (collage_id, image_id, number, kind, file))
        for image_id, number in have:
            unused = (image_id, number) not in needed
            db.execute("UPDATE collage_files SET unused_since = CASE WHEN ? THEN COALESCE(unused_since, ?) END"
                       " WHERE collage_id = ? AND image_id = ? AND number = ?",
                       (unused, time.time(), collage_id, image_id, number))

    # --- files

    def copy_path(self, owner: str, collage_id: str, image_id: str, number: int) -> Path:
        self._collage(owner, collage_id)
        row = self.lib._one("SELECT file FROM collage_files WHERE collage_id = ? AND image_id = ? AND number = ?",
                            collage_id, image_id, number)
        if row is None:
            raise not_found("Image")
        return self.lib._path(collage_id, row["file"])

    def sources(self, owner: str, collage_id: str, picture: PictureState) -> tuple[dict[str, Sources], Optional[Path]]:
        """The files each layer is drawn from: always the collage's own copies."""
        def copy(image_id: str, number: int) -> Path:
            return self.copy_path(owner, collage_id, image_id, number)

        layers = {}
        for layer in picture.layers:
            source, image = layer.edit.source, layer.photo.imageId
            original = copy(image, source.originalRevision or 0)
            cut = source.removeBackground and source.cutoutRevision is not None
            background = layer.edit.background
            layers[layer.id] = Sources(copy(image, source.cutoutRevision) if cut else original, original,
                                       copy(background.imageId, 0) if isinstance(background, Picture) else None)
        background = copy(picture.background.imageId, 0) if isinstance(picture.background, Picture) else None
        return layers, background

    # --- finished files, made as a queued job so a locked phone loses nothing

    def create_file(self, owner: str, collage_id: str, fmt: str, quality: int, marketplace: Optional[str],
                    safe: bool, accept_outdated_covers: bool = False, accept_dropped_covers: bool = False,
                    base_revision: Optional[int] = None) -> dict:
        row = self._collage(owner, collage_id)
        if base_revision is not None and base_revision != row["revision"]:  # saved elsewhere since the app looked
            raise ApiError(409, "edit_conflict", "This collage was changed somewhere else. Load it again.")
        state = json.loads(row["state"])
        dropped = self.covers_dropped(collage_id)
        if dropped and not accept_dropped_covers:  # parts hidden only in the collage, gone with a retake
            raise ApiError(409, "layer_covers_dropped", "A retake removed parts hidden in this collage.",
                           extra={"layers": dropped})
        outdated = self.covers_outdated(owner, state)
        if outdated and not accept_outdated_covers:  # asked first, never left out silently
            raise ApiError(409, "layer_covers_outdated", "A photo in this collage has newer hidden parts.",
                           extra={"layers": outdated})
        if safe:
            state = rules.ebay_safe(state, collage=True)
        self.lib._check_disk()
        export_id = secrets.token_urlsafe(16)
        plan = {"kind": "collage", "owner": owner, "revision": row["revision"], "state": state, "format": fmt,
                "quality": quality, "marketplace": marketplace, "safe": safe, "files": [],
                "warnings": rules.warnings(state, marketplace, collage=True) if marketplace else []}
        with self.lib._tx() as db:
            db.execute("INSERT INTO exports (id, batch_id, plan, skipped, total, created) VALUES (?, ?, ?, '[]', 1, ?)",
                       (export_id, collage_id, json.dumps(plan), time.time()))
        return self.file_status(owner, collage_id, export_id)

    def _file(self, owner: str, collage_id: str, export_id: str) -> sqlite3.Row:
        self._collage(owner, collage_id)
        row = self.lib._one("SELECT * FROM exports WHERE id = ? AND batch_id = ?", export_id, collage_id)
        if row is None:
            raise not_found("File")
        return row

    def file_status(self, owner: str, collage_id: str, export_id: str) -> dict:
        row = self._file(owner, collage_id, export_id)
        plan = json.loads(row["plan"])
        ready = row["status"] == "done"
        current = self.lib._one("SELECT revision FROM collages WHERE id = ?", collage_id)["revision"]
        return {"id": export_id, "status": row["status"], "revision": plan["revision"], "safe": plan["safe"],
                "current": plan["revision"] == current,
                "warnings": plan["warnings"], "expires_at": _iso(row["created"] + library_module.EXPORT_RETENTION),
                "download_url": f"/api/collages/{collage_id}/exports/{export_id}/download" if ready else None}

    def file_path(self, owner: str, collage_id: str, export_id: str) -> tuple[Path, str]:
        """The file, and the name it is downloaded as."""
        row = self._file(owner, collage_id, export_id)
        if row["status"] != "done":
            raise ApiError(409, "not_ready", "The file is not ready.")
        plan = json.loads(row["plan"])
        title = self.lib._one("SELECT title FROM collages WHERE id = ?", collage_id)["title"]
        stem = library_module.safe_name(title or "") or "collage"
        name = f"{stem}{'-ebay' if plan['safe'] else ''}.{plan['format']}"
        return self.lib._path(collage_id, f"export-{export_id}.{plan['format']}"), name

    # --- photos that change

    def using(self, image_id: str) -> list[str]:
        return [r["collage_id"] for r in self.lib._all(
            "SELECT DISTINCT collage_id FROM collage_files WHERE image_id = ? AND number = 0", image_id)]

    def cleanup(self) -> None:
        now = time.time()
        for row in self.lib._all("SELECT id FROM batches WHERE kind = 'collage' AND last_activity < ?",
                                 now - COLLAGE_RETENTION):
            self.lib._delete_batch(row["id"])
        for row in self.lib._all("SELECT * FROM collage_files WHERE unused_since < ?", now - UNUSED_COPY_RETENTION):
            with self.lib._tx() as db:
                db.execute("DELETE FROM collage_files WHERE collage_id = ? AND image_id = ? AND number = ?",
                           (row["collage_id"], row["image_id"], row["number"]))
            path = self.lib._path(row["collage_id"], row["file"])
            path.unlink(missing_ok=True)
            drop_small_copies(path)


def _text(state: dict) -> str:
    try:
        return json.dumps(state, separators=(",", ":"), allow_nan=False)
    except ValueError:
        raise ApiError(422, "invalid_edit", "The collage contains an invalid number.") from None


_collages: Optional[Collages] = None


def get_collages() -> Collages:
    global _collages
    library = library_module.get_library()  # tests replace it
    if _collages is None or _collages.lib is not library:
        _collages = Collages(library)
    return _collages


STRENGTH = {"mosaic": 1, "solid": 2}  # solid hides everything; a mosaic hides the text
COVER_SLACK = 1e-4  # of the photo: rounding in the app's own copy of a cover


def _protected(cover: dict, copies: list) -> bool:
    """Whether a copy's covers hide what this photo cover hides: one of them holds its whole area, at the same or a
    stronger style. Covers are in fractions of the original photo before turning and cropping (edit_state.Cover),
    so a layer cropped or turned differently compares the same, and "Hide them too" ends the question."""
    def box(c: dict) -> tuple[float, float, float, float]:
        x, y = c.get("x", 0), c.get("y", 0)
        return x, y, x + c.get("width", 0), y + c.get("height", 0)
    x0, y0, x1, y1 = box(cover)
    strength = STRENGTH.get(cover.get("style", "solid"), 2)
    for copy in copies:
        if not isinstance(copy, dict) or STRENGTH.get(copy.get("style", "solid"), 0) < strength:
            continue
        a0, b0, a1, b1 = box(copy)
        if a0 <= x0 + COVER_SLACK and b0 <= y0 + COVER_SLACK and a1 >= x1 - COVER_SLACK and b1 >= y1 - COVER_SLACK:
            return True
    return False
