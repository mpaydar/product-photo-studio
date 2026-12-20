import uuid
import time
from pathlib import Path
from typing import Optional

UPLOAD_DIR = Path(__file__).parent.parent / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

# TTL in seconds (1 hour)
TTL = 3600


class ImageStore:
    def __init__(self):
        self._meta: dict[str, dict] = {}

    def save(self, file_bytes: bytes, filename: str) -> str:
        image_id = uuid.uuid4().hex[:12]
        ext = Path(filename).suffix.lower() or ".png"
        dest = UPLOAD_DIR / f"{image_id}{ext}"
        dest.write_bytes(file_bytes)
        self._meta[image_id] = {
            "path": dest,
            "original_name": filename,
            "created": time.time(),
            "versions": {},
        }
        return image_id

    def save_version(self, image_id: str, version_name: str, file_bytes: bytes, ext: str = ".png") -> str:
        version_id = f"{image_id}_{version_name}"
        dest = UPLOAD_DIR / f"{version_id}{ext}"
        dest.write_bytes(file_bytes)
        if image_id in self._meta:
            self._meta[image_id]["versions"][version_name] = dest
        return version_id

    def get_path(self, image_id: str, version: Optional[str] = None) -> Optional[Path]:
        if image_id not in self._meta:
            return None
        if version and version in self._meta[image_id]["versions"]:
            return self._meta[image_id]["versions"][version]
        return self._meta[image_id]["path"]

    def get_ids(self) -> list[str]:
        return list(self._meta.keys())

    def get_meta(self, image_id: str) -> Optional[dict]:
        return self._meta.get(image_id)

    def delete(self, image_id: str) -> bool:
        meta = self._meta.pop(image_id, None)
        if meta is None:
            return False
        meta["path"].unlink(missing_ok=True)
        for vpath in meta["versions"].values():
            vpath.unlink(missing_ok=True)
        return True

    def cleanup_expired(self):
        now = time.time()
        expired = [k for k, v in self._meta.items() if now - v["created"] > TTL]
        for image_id in expired:
            self.delete(image_id)


store = ImageStore()
