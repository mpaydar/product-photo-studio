"""Never put serials in a listing (OCR spike §7.2): what the seller typed is never changed, only warned about.

A listing field warns when it holds a value covered on one of the item's photos (its keyed hash, text_read.py), an
IMEI (15 digits with a valid check digit), or a value after a serial's key ("S/N: ...", "Serial number ...").
Model numbers alone never warn: they look like serials, and buyers need them.
"""
import re
from typing import Iterable

from backend.services.text_read import keyed_hash, luhn_ok, normalised

TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9\-/.]*[A-Za-z0-9]|[A-Za-z0-9]")
IMEI = re.compile(r"(?<![\d])\d(?:[ -]?\d){14}(?![\d])")
KEYED = re.compile(r"\b(?:S/?N|SERIAL(?:\s*(?:NO|NUMBER|#))?|SERVICE\s*TAG|IMEI\d?|MEID|ESN|ICCID)\b[\s.:#=-]*"
                   r"([A-Za-z0-9][A-Za-z0-9\-]{3,30}(?: [A-Za-z0-9]{2,8}){0,3})", re.I)
JOIN = 4  # "CN0T 3S7X 0000": up to this many neighbouring words make one value
FIELDS = ("brand", "model", "category_other", "guess_label", "issue_note")


def check_text(text: str, hashes: set[str], secret: bytes) -> list[dict]:
    """[{"kind": "from_photo" | "imei" | "serial", "start", "end"}], by position; never the text itself."""
    found: list[dict] = []

    def add(kind: str, start: int, end: int) -> None:
        if not any(f["start"] < end and start < f["end"] for f in found):
            found.append({"kind": kind, "start": start, "end": end})

    if hashes:
        tokens = list(TOKEN.finditer(text))
        for i in range(len(tokens)):
            for j in range(min(len(tokens), i + JOIN), i, -1):  # the longest match first
                start, end = tokens[i].start(), tokens[j - 1].end()
                between = [text[tokens[k].end():tokens[k + 1].start()] for k in range(i, j - 1)]
                if not all(re.fullmatch(r"[ \-]{1,2}", b) for b in between):
                    continue  # words join only across a space or a dash
                value = text[start:end]
                if 5 <= len(normalised(value)) <= 24 and keyed_hash(secret, value) in hashes:
                    add("from_photo", start, end)
                    break
    for m in IMEI.finditer(text):
        if luhn_ok(re.sub(r"\D", "", m.group(0))):
            add("imei", m.start(), m.end())
    for m in KEYED.finditer(text):
        words = m.group(1).split(" ")
        while len(words) > 1 and not re.search(r"\d", words[-1]):
            words.pop()  # "C02XL0ABJGH5 on the bottom": the value ends at the last group with a digit
        value = " ".join(words)
        if re.search(r"\d", value):
            kind = "imei" if re.match(r"IMEI|MEID|ESN|ICCID", m.group(0), re.I) else "serial"
            add(kind, m.start(1), m.start(1) + len(value))
    return sorted(found, key=lambda f: f["start"])


def check_listing(listing: dict, hashes: set[str], secret: bytes) -> list[dict]:
    """[{"field": "description.ebay", "kind", "start", "end"}] for every field the seller can type in."""
    out = []
    for field, text in _texts(listing):
        out += [{"field": field, **f} for f in check_text(text, hashes, secret)]
    return out


def _texts(listing: dict) -> Iterable[tuple[str, str]]:
    for field in FIELDS:
        if listing.get(field):
            yield field, listing[field]
    for i, text in enumerate(listing.get("included") or []):
        yield f"included.{i}", text
    for part in ("title", "description"):
        for market, text in (listing.get(part) or {}).items():
            if text:
                yield f"{part}.{market}", text
