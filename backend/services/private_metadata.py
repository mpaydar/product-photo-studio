"""Remove where a photo was taken, and who took it, from an upload before it is stored, without touching its
pixels. Sellers photograph at home, so the server never keeps the location.

EXIF keeps everything else (orientation, the time taken, the camera make and model) minus the GPS block, the
maker note (Apple's and others hold location and serial numbers there), the owner and serial-number tags, and the
free-text ones (description, artist, copyright, Windows' XP* tags, the user comment, the computer's name). Every
other metadata block is dropped unless it is known to be needed: in a JPEG only JFIF, EXIF, the colour profile and
Adobe's colour marker are kept (so no comments, XMP, IPTC or a maker's own APPn); a PNG keeps no text chunks at all.
Only metadata blocks are rewritten: the compressed image data is copied byte for byte.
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
# and the user comment
PRIVATE_EXIF_TAGS = (0x927C, 0xA430, 0xA431, 0xA435, 0x9286)
# In IFD0: image description, artist, host computer, copyright, Windows' XPTitle/Comment/Author/Keywords/Subject
PRIVATE_IFD0_TAGS = (0x010E, 0x013B, 0x013C, 0x8298, 0x9C9B, 0x9C9C, 0x9C9D, 0x9C9E, 0x9C9F)


def clean_exif(raw: bytes) -> Optional[bytes]:
    """EXIF without the location and serial numbers, "Exif\\0\\0" first. None if nothing is left worth keeping."""
    exif = Image.Exif()
    exif.load(raw)
    if GPS_IFD in exif:
        del exif[GPS_IFD]
    for tag in PRIVATE_IFD0_TAGS:
        exif.pop(tag, None)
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
        elif 0xE0 <= marker <= 0xEF or marker == 0xFE:  # APPn and comments: only the ones the picture needs
            if body.startswith(_KEEP_APP.get(marker, ())):
                out.append(segment)
        else:  # tables, frame header, restart interval: the picture itself
            out.append(segment)
    return b"".join(out)


# JFIF/JFXX, the ICC colour profile (in parts), Adobe's colour transform (CMYK and YCCK). Not XMP, IPTC (APP13),
# MPF (it points at the pictures cut off above), a maker's own APPn, or a COM comment.
_KEEP_APP = {0xE0: (b"JFIF\0", b"JFXX\0"), 0xE2: (b"ICC_PROFILE\0",), 0xEE: (b"Adobe",)}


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
        elif kind in (b"iTXt", b"tEXt", b"zTXt"):  # XMP, "Raw profile", a Comment or a Location: none is kept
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
