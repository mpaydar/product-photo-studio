"""Dry run: which stored originals the current metadata rules would change, and what they would lose.

    python -m backend.scripts.stored_metadata_report LIBRARY_DIR

Reads only: the library's database is opened read-only and no file is written. Prints block and tag names, never
their values. Run it on a copy of a library, never on the one a server is using.
"""
import io
import sqlite3
import struct
import sys
from pathlib import Path

from PIL import Image

from backend.services import private_metadata as pm

EXIF_NAMES = {0x010E: "ImageDescription", 0x013B: "Artist", 0x013C: "HostComputer", 0x8298: "Copyright",
              0x9C9B: "XPTitle", 0x9C9C: "XPComment", 0x9C9D: "XPAuthor", 0x9C9E: "XPKeywords",
              0x9C9F: "XPSubject", 0x9286: "UserComment", 0x927C: "MakerNote", 0xA430: "CameraOwner",
              0xA431: "BodySerial", 0xA435: "LensSerial", pm.GPS_IFD: "GPS"}


def _jpeg_blocks(data: bytes) -> list[str]:
    blocks, pos = [], 2
    while pos + 4 <= len(data) and data[pos] == 0xFF:
        marker = data[pos + 1]
        if marker == 0xFF:
            pos += 1
            continue
        if marker == 0xDA:
            break
        length = struct.unpack(">H", data[pos + 2:pos + 4])[0]
        body = data[pos + 4:pos + 2 + length]
        if 0xE0 <= marker <= 0xEF or marker == 0xFE:
            tag = body.split(b"\0", 1)[0][:20].decode("latin-1") if marker != 0xFE else ""
            blocks.append("COM" if marker == 0xFE else f"APP{marker - 0xE0}:{tag}")
        pos += 2 + length
    return blocks


def _png_blocks(data: bytes) -> list[str]:
    blocks, pos = [], 8
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        kind = data[pos + 4:pos + 8]
        if kind in (b"tEXt", b"zTXt", b"iTXt"):
            keyword = data[pos + 8:pos + 8 + min(length, 80)].split(b"\0", 1)[0].decode("latin-1")
            blocks.append(f"{kind.decode()}:{keyword}")
        elif kind != b"IDAT":
            blocks.append(kind.decode("latin-1"))
        pos += 12 + length
    return blocks


def _exif_tags(data: bytes) -> set[str]:
    try:
        with Image.open(io.BytesIO(data)) as img:
            exif = img.getexif()
            found = {EXIF_NAMES[t] for t in exif if t in EXIF_NAMES}
            if exif.get_ifd(pm.GPS_IFD):
                found.add("GPS")
            found |= {EXIF_NAMES[t] for t in exif.get_ifd(pm.EXIF_IFD) if t in EXIF_NAMES}
            return found
    except Exception:
        return set()


def report(root: Path) -> int:
    db = sqlite3.connect(f"file:{root / 'library.db'}?mode=ro", uri=True)
    rows = db.execute("SELECT p.id, p.batch_id, p.ext, b.kind FROM photos p JOIN batches b ON b.id = p.batch_id"
                      " ORDER BY b.created, p.position").fetchall()
    changed = missing = 0
    for photo_id, batch_id, ext, kind in rows:
        path = root / batch_id / f"{photo_id}{ext}"
        if not path.exists():
            missing += 1
            continue
        data = path.read_bytes()
        cleaned = pm.strip_location(data, ext)
        if cleaned == data:
            continue
        changed += 1
        blocks = {".jpg": _jpeg_blocks, ".png": _png_blocks}.get(ext, lambda d: [])
        lost = sorted(set(blocks(data)) - set(blocks(cleaned)))
        tags = sorted(_exif_tags(data) - _exif_tags(cleaned))
        print(f"{kind:6} {photo_id}{ext}: drops {', '.join(lost + tags) or 'bytes only'}")
    print(f"{len(rows)} photos, {changed} would change, {missing} without a file")
    return 0


if __name__ == "__main__":
    sys.exit(report(Path(sys.argv[1])))
