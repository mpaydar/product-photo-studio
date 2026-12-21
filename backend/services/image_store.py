import logging
import os
import re
import uuid
import time
from pathlib import Path
from typing import Optional

from backend.errors import ApiError

logger = logging.getLogger(__name__)

UPLOAD_DIR = Path(os.environ.get("STUDIO_UPLOAD_DIR") or Path(__file__).parent.parent / "uploads")
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

# Images are deleted this long after they were last used
RETENTION_SECONDS = float(os.environ.get("STUDIO_RETENTION_HOURS") or 24) * 3600

# Only files with names this store creates are ever cleaned up
_STORED_NAME = re.compile(r"[0-9a-f]{12}(_[a-z]+)?\.(png|jpe?g|webp)")


def _write(dest: Path, data: bytes) -> None:
    """Replace the file in one step, so a reader never sees half of it."""
    temp = dest.with_name(dest.name + ".tmp")
    temp.write_bytes(data)
    os.replace(temp, dest)


class ImageStore:
    def __init__(self):
        self._meta: dict[str, dict] = {}

    def save(self, file_bytes: bytes, filename: str, ext: str) -> str:
        image_id = uuid.uuid4().hex[:12]
        dest = UPLOAD_DIR / f"{image_id}{ext}"
        _write(dest, file_bytes)
        self._meta[image_id] = {
            "path": dest,
            "original_name": filename,
            "last_used": time.time(),
            "versions": {},
            "revisions": {},
            "revision": 0,
        }
        return image_id

    def save_version(self, image_id: str, version_name: str, file_bytes: bytes, ext: str = ".png") -> str:
        meta = self._meta.get(image_id)
        if meta is None:  # deleted while it was being processed
            raise ApiError(404, "not_found", "Image not found")
        version_id = f"{image_id}_{version_name}"
        dest = UPLOAD_DIR / f"{version_id}{ext}"
        _write(dest, file_bytes)
        meta["last_used"] = time.time()
        meta["revision"] += 1
        meta["revisions"][version_name] = meta["revision"]
        # Re-insert so the last key is always the most recent edit; the UI relies on it
        versions = meta["versions"]
        versions.pop(version_name, None)
        versions[version_name] = dest
        return version_id

    def get_path(self, image_id: str, version: Optional[str] = None) -> Optional[Path]:
        if image_id not in self._meta:
            return None
        self._meta[image_id]["last_used"] = time.time()
        if version:
            return self._meta[image_id]["versions"].get(version)
        return self._meta[image_id]["path"]

    def get_ids(self) -> list[str]:
        return list(self._meta.keys())

    def get_meta(self, image_id: str) -> Optional[dict]:
        return self._meta.get(image_id)

    def version_info(self, image_id: str) -> dict:
        """The version fields included in API responses."""
        meta = self._meta[image_id]
        return {"versions": list(meta["versions"]), "version_revisions": dict(meta["revisions"])}

    def latest_version(self, image_id: str, among: Optional[tuple[str, ...]] = None) -> Optional[str]:
        """Most recently saved version, optionally limited to some names. None means the original."""
        meta = self._meta.get(image_id)
        if meta is None:
            return None
        names = [v for v in meta["versions"] if among is None or v in among]
        return max(names, key=lambda v: meta["revisions"][v], default=None)

    def delete(self, image_id: str) -> bool:
        meta = self._meta.pop(image_id, None)
        if meta is None:
            return False
        meta["path"].unlink(missing_ok=True)
        for vpath in meta["versions"].values():
            vpath.unlink(missing_ok=True)
        return True

    def cleanup_expired(self):
        cutoff = time.time() - RETENTION_SECONDS
        for image_id in [k for k, v in self._meta.items() if v["last_used"] < cutoff]:
            self.delete(image_id)
        # Files left behind by an earlier run of the server
        for path in UPLOAD_DIR.iterdir():
            if path.name[:12] in self._meta or not _STORED_NAME.fullmatch(path.name):
                continue
            try:
                if path.stat().st_mtime < cutoff:
                    path.unlink()
            except FileNotFoundError:
                pass
            except OSError:  # one stuck file must not keep the others
                logger.exception("Could not delete %s", path.name)


store = ImageStore()
