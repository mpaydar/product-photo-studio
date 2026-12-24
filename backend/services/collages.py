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
from typing import Any, Optional

from backend.errors import ApiError
from backend.services.edit_state import Picture
from backend.services import library as library_module
from backend.services import rules
from backend.services.library import Library, _iso, copy_file, drop_small_copies, merge_layer_covers, not_found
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
        return {**self._json(row), "state": state, "layers": self._layer_news(owner, collage_id, state)}

    def _layer_news(self, owner: str, collage_id: str, state: dict) -> dict:
        """What has changed for each layer's photo since it was added: newer edits, a finished cutout."""
        news = {}
        for layer in state.get("layers", []):
            image_id = layer["photo"]["imageId"]
            photo = self._source_photo(owner, image_id)
            shows = self.lib.copy_picture(collage_id, image_id)
            # Not a cutout of the picture before a retake (or of an undone one): it would show the wrong photo
            gone = self.lib.gone_ranges(image_id)
            cutout = max((r["number"] for r in self.lib._all(
                "SELECT number FROM collage_files WHERE collage_id = ? AND image_id = ? AND name = 'nobg'",
                collage_id, image_id) if not any(a <= r["number"] <= b for a, b in gone)), default=None)
            news[layer["id"]] = {
                "photo_exists": photo is not None,
                "edit_revision": photo["edit_revision"] if photo is not None else None,
                "cutout_ready": cutout if self.lib.copy_is_current(collage_id, image_id) else None,
                "picture": shows,
            }
        return news

    # --- saving

    def create(self, owner: str, state: dict, title: Optional[str] = None) -> dict:
        picture = self._read(state)
        self.lib._check_disk()
        now = time.time()
        collage_id = secrets.token_urlsafe(16)
        with self.lib._tx() as db:
            self._check_layer_pictures(owner, None, picture)
            self._check_pictures(owner, picture)
            db.execute("INSERT INTO batches (id, owner, kind, mode, model, marketplaces, created, last_activity)"
                       " VALUES (?, ?, 'collage', 'manual', '', '[]', ?, ?)", (collage_id, owner, now, now))
            self._keep_copies(db, owner, collage_id, picture)
            db.execute("INSERT INTO collages (id, revision, state, title, updated) VALUES (?, 1, ?, ?, ?)",
                       (collage_id, _text(state), title, now))
        return self._json(self._collage(owner, collage_id))

    def save(self, owner: str, collage_id: str, state: dict, base_revision: int, title: Optional[str] = None,
             purge: Optional[list[str]] = None) -> dict:
        """`purge`: photos removed for good, such as one that shows something private. Their copies, previews
        and every finished file of this collage are deleted at once; there is no undo for them."""
        picture = self._read(state)
        purge = sorted(set(purge or []))
        if set(purge) & picture.image_ids():
            raise ApiError(422, "purge_in_use", "A photo to remove is still in the collage.")
        with self.lib._tx() as db:
            row = self._collage(owner, collage_id)
            saved = json.loads(row["state"])
            # After a retake both are true: an app that sends numbers is told of the retake, an older one, which
            # doesn't know that answer, of the conflict
            if any(layer.photo.picture is not None for layer in picture.layers):
                self._check_layer_pictures(owner, collage_id, picture)
                self._check_pictures(owner, picture, saved)
            if row["revision"] != base_revision:
                raise ApiError(409, "edit_conflict", "This collage was changed somewhere else. Load it again.")
            self._check_pictures(owner, picture, saved)
            self._keep_copies(db, owner, collage_id, picture)
            files = []
            if purge:
                marks = ",".join("?" * len(purge))
                db.execute(f"DELETE FROM collage_files WHERE collage_id = ? AND image_id IN ({marks})",
                           (collage_id, *purge))
                db.execute(f"DELETE FROM collage_pictures WHERE collage_id = ? AND image_id IN ({marks})",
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

    def _check_layer_pictures(self, owner: str, collage_id: Optional[str], picture: PictureState) -> None:
        """A layer whose edit was made for another picture than the collage's own copy shows is refused: its covers
        would hide the wrong place. A photo new to the collage is copied now, so there the photo's picture counts."""
        for layer in picture.layers:
            image_id, made_for = layer.photo.imageId, layer.photo.picture
            if made_for is None:
                continue
            if collage_id is not None and self.lib._one(
                    "SELECT 1 FROM collage_files WHERE collage_id = ? AND image_id = ? AND number = 0", collage_id, image_id):
                shows = self.lib.copy_picture(collage_id, image_id)
            else:  # a missing photo is answered by _keep_copies
                shows = self.lib.picture(image_id) if self._source_photo(owner, image_id) is not None else None
            if shows is not None and made_for != shows:
                raise ApiError(409, "picture_changed", "A photo in this collage was retaken. Load it again.")

    def _check_pictures(self, owner: str, picture: PictureState, saved: Optional[dict] = None) -> None:
        """A layer may not bring back a picture its photo no longer shows: another device had the collage open from
        before a retake. What the saved collage draws already stays allowed: one made from a retaken photo whose
        retake was undone later is still the seller's."""
        def named(layers: list[tuple[str, Any]]) -> set[tuple[str, int]]:
            return {(image, number) for image, source in layers
                    for number in (source.get("originalRevision"), source.get("cutoutRevision")) if number}

        had = named([(layer["photo"]["imageId"], (layer.get("edit") or {}).get("source") or {})
                     for layer in (saved or {}).get("layers") or []])
        now = named([(layer.photo.imageId, layer.edit.source.model_dump()) for layer in picture.layers])
        for image_id, number in sorted(now - had):
            if self._source_photo(owner, image_id) is not None:  # else _keep_copies answers
                self.lib._check_picture(image_id, number, None)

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
            if number == 0:
                self.lib.set_copy_picture(db, collage_id, image_id, self.lib.picture(image_id))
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

    def with_finds(self, collage_id: str, state: dict) -> dict:
        """The state with each layer's photo's current text-read covers merged in (Library.find_covers), as the app
        does: a layer's edit is its own copy, so a serial found after a retake would show otherwise. 409
        text_pending while a photo's read is still to come; it is asked for first in line."""
        state = json.loads(json.dumps(state))
        pending = []
        for image_id in dict.fromkeys((layer.get("photo") or {}).get("imageId") for layer in state.get("layers") or []):
            if not image_id or not self.lib.finds_fit(collage_id, image_id):
                continue
            covers = self.lib.find_covers(image_id)
            if covers is None:
                pending.append(image_id)
            elif covers:
                merge_layer_covers(state, image_id, covers)
        if pending:
            estimates = [5]
            for image_id in pending:
                self.lib.ask_text_soon(image_id)
                row = self.lib._one("SELECT * FROM text_reads WHERE photo_id = ?", image_id)
                if row is not None:
                    estimates.append(self.lib._text_estimate(row))
            wait = max(estimates)
            raise ApiError(409, "text_pending", "Checking the photos for serial numbers first. Try again in a moment.",
                           retry_after=min(wait, 30), extra={"photo_ids": pending, "estimate_seconds": wait})
        return state

    def create_file(self, owner: str, collage_id: str, fmt: str, quality: int, marketplace: Optional[str],
                    safe: bool) -> dict:
        row = self._collage(owner, collage_id)
        state = self.with_finds(collage_id, json.loads(row["state"]))
        if safe:
            state = rules.ebay_safe(state, collage=True)
        self.lib._check_disk()
        export_id = secrets.token_urlsafe(16)
        plan = {"kind": "collage", "owner": owner, "revision": row["revision"], "state": state, "format": fmt,
                "quality": quality, "marketplace": marketplace, "safe": safe, "files": [],
                "covered": self.lib.copy_layers_covered(collage_id),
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
        return {"id": export_id, "status": row["status"], "revision": plan["revision"], "safe": plan["safe"],
                "warnings": plan["warnings"], "unchecked": plan.get("unchecked", []), "expires_at": _iso(row["created"] + library_module.EXPORT_RETENTION),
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
                if row["number"] == 0:
                    db.execute("DELETE FROM collage_pictures WHERE collage_id = ? AND image_id = ?",
                               (row["collage_id"], row["image_id"]))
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
