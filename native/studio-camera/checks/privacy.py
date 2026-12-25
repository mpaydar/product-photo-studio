"""Reads photos back from disk with other readers than the plugin's own (raw bytes and Pillow).

privacy.py FOLDER: compares planted-*.jpg with clean-*.jpg.  privacy.py --one FILE [orientation]: one cleaned photo.
"""
import sys
from pathlib import Path

from PIL import ExifTags, Image, ImageChops

Image.MAX_IMAGE_PIXELS = None
WORDS = [b"PLANTEDPLACE", "PLANTEDPLACE".encode("utf-16-le"), "PLANTEDPLACE".encode("utf-16-be"), b"GPS", b"ns.adobe.com", b"Photoshop 3.0", b"+01:00", b"planted"]
bad = 0


def say(ok, text):
    global bad
    bad += not ok
    print("  ok   " if ok else "  WRONG", text)


def blocks(b):
    i, found = 2, []
    while b[i] == 0xFF and b[i + 1] != 0xDA:
        n = int.from_bytes(b[i + 2:i + 4], "big")
        found.append((b[i + 1], b[i + 4:i + 18].split(b"\0")[0]))
        i += 2 + n
    return [(f"{m:02X}", name.decode("latin1")) for m, name in found if 0xE0 <= m <= 0xEF or m == 0xFE]


def look(path, turn):
    b = path.read_bytes()
    print(path.name, len(b), "bytes, blocks:", blocks(b))
    head = b[:b.index(b"\xff\xda")] + b[b.rindex(b"\xff\xd9"):]  # "GPS" could turn up by chance in picture data
    say(not [w for w in WORDS if w in head] and not [w for w in WORDS[:3] if w in b], "none of the planted words or blocks in the bytes")
    say(b.count(b"\xff\xd9") >= 1 and b.endswith(b"\xff\xd9"), "nothing after the picture")
    im = Image.open(path)
    exif = im.getexif()
    say(not exif.get_ifd(ExifTags.IFD.GPSInfo) and ExifTags.IFD.GPSInfo not in exif, "no GPS in EXIF")
    inside = exif.get_ifd(ExifTags.IFD.Exif)
    names = sorted([ExifTags.TAGS.get(k, hex(k)) for k in list(exif) + list(inside)])
    say(not {"MakerNote", "UserComment", "ImageDescription", "Artist", "BodySerialNumber", "OffsetTimeOriginal"} & set(names), f"only harmless fields: {names}")
    say(exif.get(ExifTags.Base.Orientation, 1) == turn, f"turn kept: {turn}")
    say(inside.get(ExifTags.Base.ExposureTime) == 0.008 and inside.get(ExifTags.Base.ISOSpeedRatings) == 64 and inside.get(ExifTags.Base.DateTimeOriginal) == "2026:12:25 12:00:00", "exposure, ISO and date kept")
    return im


if sys.argv[1] == "--one":
    im = look(Path(sys.argv[2]), int((sys.argv + ["6"])[3]))
    print("  size", im.size)
else:
    out = Path(sys.argv[1])
    for turn in (1, 6):
        planted = out / f"planted-{turn}.jpg"
        b = planted.read_bytes()
        was = Image.open(planted)
        print(planted.name, len(b), "bytes, blocks:", blocks(b))
        # The test is worth something only if the place really is in there
        say(all(w in b for w in (WORDS[0], WORDS[4], WORDS[5], WORDS[6])) and bool(was.getexif().get_ifd(ExifTags.IFD.GPSInfo)), "the place IS in the planted photo")
        now = look(out / f"clean-{turn}.jpg", turn)
        say(now.size == was.size and ImageChops.difference(now.convert("RGB"), was.convert("RGB")).getbbox() is None, f"same picture, pixel for pixel {now.size}")
        say(now.info.get("icc_profile") == was.info.get("icc_profile") and bool(now.info.get("icc_profile")), "colour profile kept")
print("PROBLEMS" if bad else "ALL OK")
sys.exit(bool(bad))
