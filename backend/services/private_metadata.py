"""Remove where a photo was taken, and who took it, from an upload before it is stored, without touching its
pixels. Sellers photograph at home, so the server never keeps the location.

EXIF keeps everything else (orientation, the time taken, the camera model) minus the GPS block, the maker
note (Apple's and others hold location and serial numbers there) and the owner and serial-number tags. XMP and
IPTC, which can repeat the location, are dropped. The colour profile is kept. Only metadata blocks are
rewritten: the compressed image data is copied byte for byte.
"""
import io
import logging
import struct
import zlib
from typing import Optional

from PIL import Image

logger = logging.getLogger(__name__)

GPS_IFD, EXIF_IFD = 0x8825, 0x8769
# In the EXIF IFD: maker note, camera owner, body serial, lens make/model/serial
PRIVATE_EXIF_TAGS = (0x927C, 0xA430, 0xA431, 0xA435)


def clean_exif(raw: bytes) -> Optional[bytes]:
    """EXIF without the location and serial numbers, "Exif\\0\\0" first. None if nothing is left worth keeping."""
    exif = Image.Exif()
    exif.load(raw)
    if GPS_IFD in exif:
        del exif[GPS_IFD]
    if EXIF_IFD in exif:
        inner = exif.get_ifd(EXIF_IFD)
        for tag in PRIVATE_EXIF_TAGS:
            inner.pop(tag, None)
    return exif.tobytes() if len(exif) else None


def strip_location(data: bytes, ext: str) -> bytes:
    """`ext` as check_upload returns it. A file that can't be parsed is stored as it is, which is logged."""
    try:
        if ext == ".jpg":
            return _jpeg(data)
        if ext == ".png":
            return _png(data)
        if ext == ".webp":
            return _webp(data)
    except Exception:
        logger.warning("Could not remove the location from an upload; it is stored as sent", exc_info=True)
    return data


def _jpeg(data: bytes) -> bytes:
    # A phone's MPO holds more pictures after the first (depth, HDR gain map), each with its own EXIF: only the
    # first, the photo itself, is kept
    with Image.open(io.BytesIO(data)) as img:
        entries = (getattr(img, "mpinfo", None) or {}).get(0xB002) or []
    if len(entries) > 1 and entries[0].get("Size"):
        data = data[:entries[0]["Size"]]
    if data[:2] != b"\xff\xd8":
        raise ValueError("not a JPEG")
    out, pos = [b"\xff\xd8"], 2
    while pos < len(data):
        if data[pos] != 0xFF:
            raise ValueError("bad marker")
        marker = data[pos + 1]
        if marker == 0xFF:  # fill byte
            pos += 1
            continue
        if marker == 0xDA:  # start of scan: from here on, the image data, copied as it is
            out.append(data[pos:])
            break
        length = struct.unpack(">H", data[pos + 2:pos + 4])[0]
        segment, body = data[pos:pos + 2 + length], data[pos + 4:pos + 2 + length]
        pos += 2 + length
        if marker == 0xE1 and body.startswith(b"Exif\0\0"):
            exif = clean_exif(body)
            if exif:
                out.append(b"\xff\xe1" + struct.pack(">H", len(exif) + 2) + exif)
        elif marker == 0xE1 and body.startswith((b"http://ns.adobe.com/", b"XMP\0")):  # XMP and extended XMP
            continue
        elif marker == 0xED:  # IPTC (Photoshop)
            continue
        elif marker == 0xE2 and body.startswith(b"MPF\0"):  # points at the pictures cut off above
            continue
        else:
            out.append(segment)
    return b"".join(out)


def _chunk(kind: bytes, body: bytes) -> bytes:
    return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))


def _png(data: bytes) -> bytes:
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    out, pos = [data[:8]], 8
    while pos < len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        kind, body = data[pos + 4:pos + 8], data[pos + 8:pos + 8 + length]
        whole = data[pos:pos + 12 + length]
        pos += 12 + length
        if kind == b"eXIf":
            exif = clean_exif(b"Exif\0\0" + body)
            if exif:
                out.append(_chunk(b"eXIf", exif[6:]))
        elif kind in (b"iTXt", b"tEXt", b"zTXt") and body.split(b"\0", 1)[0] in (
                b"XML:com.adobe.xmp", b"Raw profile type exif", b"Raw profile type APP1", b"Raw profile type iptc"):
            continue
        else:
            out.append(whole)
        if kind == b"IEND":
            break
    return b"".join(out)


def _webp(data: bytes) -> bytes:
    if data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        raise ValueError("not a WebP")
    chunks, pos = [], 12
    while pos + 8 <= len(data):
        kind, length = data[pos:pos + 4], struct.unpack("<I", data[pos + 4:pos + 8])[0]
        body = data[pos + 8:pos + 8 + length]
        pos += 8 + length + (length & 1)
        if kind == b"EXIF":
            raw = body if body.startswith(b"Exif\0\0") else b"Exif\0\0" + body
            exif = clean_exif(raw)
            if exif:
                chunks.append([kind, exif[6:]])
        elif kind == b"XMP ":
            continue
        else:
            chunks.append([kind, body])
    for chunk in chunks:  # VP8X flags say which metadata chunks follow: EXIF 0x08, XMP 0x04
        if chunk[0] == b"VP8X":
            flags = chunk[1][0] & ~0x04
            if not any(kind == b"EXIF" for kind, _ in chunks):
                flags &= ~0x08
            chunk[1] = bytes([flags]) + chunk[1][1:]
    body = b"".join(kind + struct.pack("<I", len(b)) + b + b"\0" * (len(b) & 1) for kind, b in chunks)
    return b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WEBP" + body
