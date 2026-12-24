"""Reading text on labels and screens (OCR spike 2026-12-22, RapidOCR approved by the supervisor): the brand and
model printed on a label, and the regions to cover (serial numbers, IMEIs, device and account names, barcodes,
what's on a screen).

- The engine runs in the model process, one job at a time, from the model files in STUDIO_OCR_DIR, each checked
  by its SHA-256. It never downloads anything.
- Privacy: OCR runs only on this server. The raw text of sensitive lines is never stored or returned: only its
  box, kind, and a keyed hash (HMAC-SHA256 with a per-install secret) of the normalised value, enough to recognise
  the same serial if it's typed into a listing later. Brand and model text are kept: they're the useful part.
- Background work: after cutouts, when nothing else waits. A seller's own request comes first.
"""
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
from concurrent.futures import Future, ThreadPoolExecutor, TimeoutError as FutureTimeout
from pathlib import Path
from typing import Optional

import cv2
import numpy as np

from backend.services import fake_models

logger = logging.getLogger(__name__)

OCR_DIR = os.environ.get("STUDIO_OCR_DIR") or None
FILES = {  # rapidocr 3.10.1's own files and hashes (its default_models.yaml)
    "det": ("PP-OCRv6_det_small.onnx", "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f"),
    "rec": ("PP-OCRv6_rec_small.onnx", "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884"),
    "cls": ("ch_ppocr_mobile_v2.0_cls_mobile.onnx", "e47acedf663230f8863ff1ab0e64dd2d82b838fceb5957146dab185a89d6215c"),
}
# Off (0) on a slow computer: a seller's own read is then upright only, about a third of the time (the iMac: 25 s)
TURNS = os.environ.get("STUDIO_OCR_TURNS", "1") != "0"
# Seconds a read takes here, upright only and with the turned reads: these until reads on this server were timed
# (the iMac's i3 for a 1920 px photo), then a running average of the last ones. For the app's "about N s".
READ_SECONDS = {False: 30.0, True: 75.0}
_timed: set[bool] = set()


def note_seconds(turns: bool, seconds: float) -> None:
    turns = turns and TURNS
    READ_SECONDS[turns] = seconds if turns not in _timed else 0.7 * READ_SECONDS[turns] + 0.3 * seconds
    _timed.add(turns)


def expected_seconds(turns: bool) -> float:
    return READ_SECONDS[turns and TURNS]


MAX_SIDE = 1920        # the photo is read at most this size (the spike's size)
BOX_THRESH = 0.3       # recall first: a missed line on a screen is the costly mistake (spike §8: 91 of 91)
READ_MIN = 0.5         # brand and model come only from lines read at least this well
SUGGEST_MIN = 0.90     # "Is this right?" only from this score up (spike §7.3)
COVER_PAD = 0.15       # of the text height, around a cover
_engine: dict = {}


def available() -> bool:
    return bool(OCR_DIR) or fake_models.enabled()


# --- in the model process

def _get_engine():
    if "ocr" not in _engine:
        from rapidocr import RapidOCR

        from backend.services.bg_removal import _checked

        paths = {k: _checked(Path(OCR_DIR or "") / name, sha) for k, (name, sha) in FILES.items()}
        _engine["ocr"] = RapidOCR(params={
            "Global.log_level": "error", "Global.text_score": 0.0, "Global.use_cls": True,
            "Det.box_thresh": BOX_THRESH, "Det.model_path": paths["det"], "Rec.model_path": paths["rec"],
            "Cls.model_path": paths["cls"]})
    return _engine["ocr"]


def _once(rgb: np.ndarray) -> list[dict]:
    res = _get_engine()(np.ascontiguousarray(rgb[:, :, ::-1]))
    if res.boxes is None:
        return []
    out = []
    for text, score, quad in zip(res.txts or [""] * len(res.boxes), res.scores or [0] * len(res.boxes), res.boxes):
        q = np.asarray(quad, np.float64)
        height = min(np.linalg.norm(q[1] - q[0]), np.linalg.norm(q[3] - q[0]))  # quads may be turned
        out.append({"text": text, "conf": round(float(score), 3), "line_height": round(float(height), 1),
                    "box": [int(q[:, 0].min()), int(q[:, 1].min()), int(np.ceil(q[:, 0].max())),
                            int(np.ceil(q[:, 1].max()))],
                    "quad": [[round(float(x), 1), round(float(y), 1)] for x, y in q]})  # the reader's corners
    return out


def run_lines(rgb: np.ndarray, turns: bool) -> list[dict]:
    """Every text line: {"text", "conf", "line_height", "box": [x0, y0, x1, y1]} in rgb's pixels. With turns, a
    second and third read of the photo turned a quarter each way keep the long lines that only read turned
    (sideways labels: the spike's Dell labels)."""
    lines = _once(rgb)
    if not turns:
        return lines
    h, w = rgb.shape[:2]
    for k, back in ((1, lambda x, y: (w - 1 - y, x)), (3, lambda x, y: (y, h - 1 - x))):
        for line in _once(np.rot90(rgb, k)):
            x0, y0, x1, y1 = line["box"]
            if x1 - x0 < 2 * (y1 - y0):
                continue  # short: read upright already
            (a, b), (c, d) = back(x0, y0), back(x1, y1)
            line["box"] = [min(a, c), min(b, d), max(a, c), max(b, d)]
            if "quad" in line:
                line["quad"] = [list(back(x, y)) for x, y in line["quad"]]
            line["turned"] = True
            lines.append(line)
    return lines


def unload() -> None:
    _engine.clear()


# --- in the server

def read_lines(rgb: np.ndarray, turns: bool, stop_when=None) -> list[dict]:
    """The lines of a photo, at most MAX_SIDE, in the photo's own pixels. Turned reads only if TURNS allows them.
    stop_when: as model_process.run's (model_process.Stopped)."""
    if fake_models.enabled():
        return fake_models.text_lines(rgb)
    from backend.services import model_process

    h, w = rgb.shape[:2]
    scale = min(1.0, MAX_SIDE / max(h, w))
    small = rgb if scale == 1 else cv2.resize(rgb, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)
    raw = model_process.models.run("ocr", {"turns": turns and TURNS}, np.ascontiguousarray(small), stop_when=stop_when)
    lines = json.loads(raw.tobytes().decode())
    for line in lines:
        line["box"] = [round(v / scale) for v in line["box"]]
        if "quad" in line:
            line["quad"] = [[x / scale, y / scale] for x, y in line["quad"]]
        line["line_height"] = round(line["line_height"] / scale, 1)
    return lines


# --- what the lines say (the spike's fields.py, with the privacy rules)

BRANDS = ["Apple", "Samsung", "Google", "Dell", "Lenovo", "ThinkPad", "HP", "Hewlett-Packard", "Asus", "Acer", "Toshiba",
          "Sony", "PlayStation", "Microsoft", "Xbox", "Nintendo", "Nokia", "Motorola", "LG", "OnePlus", "Xiaomi", "Huawei",
          "Bose", "Beats", "JBL", "Canon", "Nikon", "Fujifilm", "Panasonic", "Garmin", "Fitbit", "MSI", "Razer",
          "Logitech", "Alienware", "Surface", "iPhone", "iPad", "MacBook", "Galaxy", "Pixel", "GAME BOY", "NINTENDO64"]
PARENT = {"ThinkPad": "Lenovo", "iPhone": "Apple", "iPad": "Apple", "MacBook": "Apple", "Galaxy": "Samsung",
          "Pixel": "Google", "PlayStation": "Sony", "Xbox": "Microsoft", "Surface": "Microsoft", "GAME BOY": "Nintendo",
          "NINTENDO64": "Nintendo", "Alienware": "Dell", "Hewlett-Packard": "HP"}
MODEL_KEY = re.compile(r"(?:\bMODEL(?:\s*(?:NO|NUMBER|NAME)(?![A-Za-z]))?|\bTYPE\b|\bPRODUCT\s*ID\b|型号|型號)[\s.:：/型号號]*"
                       r"([A-Z0-9][A-Z0-9\-]{1,15}(?:\s?[A-Z0-9]{1,6})?)", re.I)
APPLE_MODEL = re.compile(r"\bA\d{4}\b")
MODEL_SHAPE = re.compile(r"[A-Za-z0-9][A-Za-z0-9\- ]{1,19}")
# An order number's key: not after a hyphen (Re-order No. is a part number, Pre-order a word), and words after it in
# the same piece only with a digit ("Order No. 48213377", but not "In order no parts are missing"), or a label's own
# bracket or capitalised word ("Order No. (web)", "Order No. Customer"), or a value in capitals ("Order No. ABCQWE").
# With nothing more, its value may be the next piece or the row below
_ORDER_AFTER = r"[\s.:#]*$|.*\d"
_NOT_REORDER = r"(?<!pre-)(?<!\bre-)"  # Pre-order, Re-order No. (a part number); Sales-Order No. is a key
_ORDER_LABEL = (_NOT_REORDER + r"(?<!\w)(?-i:Order|ORDER)\s*(?-i:(?:No|NO|Number|NUMBER|ID)\s*[.:#]|#)(?=[\s.:#]*"
                r"(?-i:\([^()]{1,15}\)|[A-Z][a-z]{1,11}|[A-Z]{4,24})[\s.:#]*$)")  # as a label writes it
ORDER_VALUE = re.compile(r"[A-Z0-9-]{4,24}")  # an order number read in its key's own piece, letters only too


def _order_like(pieces: list[dict], model: Optional[dict], brand: Optional[dict]) -> bool:
    """An order number read apart from a key with a word after it ("Order No. Customer"): 4 digits in all, spaces
    and all, or letters mixed with digits without a space; never a product's name (a brand, or the model read on
    this photo): "Sony" or "Bose QC45" isn't one."""
    texts = [p["text"].strip(" :#.") for p in pieces]
    if not texts:
        return False
    joined = " ".join(texts)
    a = _alnum(joined)
    if any(b.lower() in joined.lower() for b in BRANDS if len(b) >= 3) or (brand and brand["value"].lower() in joined.lower()):
        return False
    if model and normalised(model["value"]) in normalised(joined):
        return False
    digits = sum(c.isdigit() for c in a)
    return digits >= 4 or (0 < digits < len(a) and not any(" " in s for s in texts))
# S/N needs no word end after it: "S/N5CG1234XYZ" is read as one piece
SECRET_KEY = re.compile(r"(?:\bS/N|\b(?:SN|SERIAL(?:\s*(?:NO|NUMBER))?|SERVICE\s*TAG|IMEI\d?|MEID|ESN|EID|DS/N|DEVICE\s*NAME|"
                        r"EXPRESS\s*SERVICE|ICCID|MAC(?:\s*ADDRESS)?|WI-?FI\s*ADDRESS|BLUETOOTH\s*ADDRESS|APPLE\s*ID|"
                        r"GAMERTAG|ACCOUNT|COMPUTER\s*NAME|USER\s*NAME|PASS(?:WORD|CODE|PHRASE|KEY)|WPA2?\s*KEY|SSID|NETWORK\s*NAME|"
                        r"WI-?FI\s*(?:NAME|NETWORK)|" + _NOT_REORDER + r"ORDER\s*(?:NO|NUMBER|ID)\b(?=" + _ORDER_AFTER + r"))\b|" + _NOT_REORDER + r"(?<!\w)ORDER\s*#(?="
                        + _ORDER_AFTER + r")|" + _ORDER_LABEL + ")",
                        re.I)
FLIPPED_KEY = re.compile(r"^\W*N/S\W*$", re.I)  # a sideways S/N read upside down
# SN stuck to its value (SN5CG1234XYZ, or SN47QJT 3KRW P2V6 in spaced pieces: 7 letters and digits in all), with
# two digits in its first piece; not a chip name (SN74LS00N, SN75176)
STUCK_KEY = re.compile(r"(?<![A-Za-z0-9])SN(?!(?:54|55|65|74|75)[A-Z0-9])(?=[A-Z0-9-]{3,}(?: ?[A-Z0-9-]){4,})"
                       r"(?=[A-Z-]*\d[A-Z-]*\d)")
# Another field starts here: a serial's value stops before it, so part numbers stay readable
OTHER_KEY = re.compile(r"^\W*(?:P/?N\b|PART\b|MODEL\b|TYPE\b|CAPACITY\b|REV\b|FCC\b|IC\b|DATE\b|MADE\b|INPUT\b|"
                       r"OUTPUT\b|REF\b)", re.I)
OTHER_KEY_INSIDE = re.compile(r"\b(?:P/?N|MODEL|REV|CAPACITY)\b", re.I)
# Finding a key's value, in line heights: the first piece may be this far to the right, the next ones this close;
# pieces share a row when they overlap this share of the lower one; the row below starts within this
FIRST_GAP, NEXT_GAP, SAME_ROW, BELOW = 8.0, 1.5, 0.5, 2.5
# Past FIRST_GAP (a settings screen's far right column) a value must look like one by itself, and on a label the
# label must go on up to it: a scrap past the label's edge is never taken
SERIAL_MIN = 5  # letters and digits a serial's value has at least
NAME_KEYS = {"name", "device name", "phone name", "owner", "about name"}
NOT_SECRET = re.compile(r"\b(?:FCC|IC|P/N|PN|CMII|REF|ICES|ETA|ANATEL|NOM|BLUETOOTH MODEL|MODEL|TYPE|RATING|INPUT|"
                        r"PAT|PATENT|LBL|REN|CE\d|E\d{6}|LR\d)\b", re.I)
# A number after "No." on a plate is its serial: No. 004732, № 12345, Nr. 4711-22, N 51836 27 (5+ digits)
# ...but not a part's, model's, item's, catalogue's or lot's number: Part No. 4471-22
NOT_NUMBER_KEY = re.compile(r"\b(?:PART|MODEL|ITEM|CAT(?:ALOG(?:UE)?)?|LOT)\.?\s*$", re.I)
NUMBER_KEY = re.compile(r"(?<![A-Za-z0-9])(?:No\.?|NO\.?|№|Nr\.?|NR\.?|N(?=\s))\s*[:#]?\s*(\d[\d \-]{3,}\d)(?![\dA-Za-z])")
# Capital letters, a space, then a long run of digits (Y 0274519): often a serial, not sure enough to cover
SPACED_SERIAL = re.compile(r"(?<![A-Za-z0-9])[A-Z]{1,3} \d{6,12}(?![\dA-Za-z])")
# A MAC (Wi-Fi, Bluetooth or Ethernet address) by its shape, whatever its key says ("Bluetooth" alone on an About
# screen): six hex pairs with colons or dashes, or three groups of four with dots. The reader may see 0 as O
MAC_ADDRESS = re.compile(r"(?<![0-9A-Za-z:.-])(?:[0-9A-FO]{2}(?:\s?[:-]\s?[0-9A-FO]{2}){5}"
                         r"|[0-9A-FO]{4}\.[0-9A-FO]{4}\.[0-9A-FO]{4})(?![0-9A-Za-z:.-])", re.I)
# A memory module's speed or kind, not a serial: PC4-2666V, PC3L-12800S, PC4-2666V-SA1-11, DDR4-3200, LPDDR5X-8533
MEMORY_SPEC = re.compile(r"(?:PC\d{1,2}L?|(?:LP)?DDR\d[LX]?)-\d{3,5}[A-Z]{0,3}(?:-[A-Z0-9]{2,4}){0,2}", re.I)
USER_PATH = re.compile(r"[A-Z]:\\{1,2}Users\\{1,2}[^\\\s]+", re.I)  # C:\Users\alex\battery-report.html
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
PHONE = re.compile(r"(?<![\d])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)")


def _kind_of_key(text: str) -> str:
    t = text.upper()
    if re.search(r"IMEI|MEID|ESN|ICCID|\bEID\b", t):
        return "imei"
    if re.search(r"NAME|APPLE\s*ID|GAMERTAG|ACCOUNT|OWNER|PASS|WPA|SSID|WI-?FI\s*NETWORK", t):
        return "name"
    if re.search(r"MAC|ADDRESS", t):
        return "address"
    return "serial"


def luhn_ok(digits: str) -> bool:
    total = 0
    for i, c in enumerate(reversed(digits)):
        n = int(c) * (2 if i % 2 else 1)
        total += n - 9 if n > 9 else n
    return total % 10 == 0


def looks_like_serial(token: str) -> bool:
    t = token.strip(".,;:()")
    if not 6 <= len(t.replace("-", "")) <= 20:
        return False
    letters, digits = sum(c.isalpha() for c in t), sum(c.isdigit() for c in t)
    if re.fullmatch(r"\d{2,6}(?:-\d{2,10}){1,4}", t) and digits >= 9:
        return True  # 34-065-827-47 (an express service code)
    if re.fullmatch(r"\d{2,6}-\d{4,10}", t) or re.fullmatch(r"[A-Z]{1,3}\d{7,12}", t):
        return True  # 9412-389022, AJ10005957
    if re.fullmatch(r"[A-Z]{2,4}-\d{2,4}[A-Z]?", t):
        return False  # a model number: HAC-001, CUH-1215A
    if re.fullmatch(r"\d+(?:\.\d+)?(?:V|W|A|MA|MAH|WH|VA|HZ|KHZ|MHZ|GHZ)", t, re.I):
        return False  # a rating: 65W, 19.5V, 5000mAh, 60Hz
    if MEMORY_SPEC.fullmatch(t):
        return False  # a memory module's speed: PC4-2666V, DDR4-3200
    return letters >= 2 and digits >= 3 and t.upper() == t


def tidy_model(text: str) -> tuple[str, bool]:
    """Drops a rating after the model (4338 20V) and reads O as 0 between digits or after a dash (AGB-OO1).
    Returns the model and whether a letter was read as a digit."""
    words = [w for w in text.split() if not re.fullmatch(r"\d+(?:\.\d+)?[VWA]", w, re.I)]
    before = " ".join(words)
    after = re.sub(r"(?<=[\d-])O|O(?=\d)", "0", re.sub(r"(?<=[\d-])O(?=O)", "0", before))
    return after, after != before


def _value_of(key_line: dict, lines: list[dict]) -> Optional[dict]:
    """For screens: the value next to a key (same row, to the right) or just below it."""
    x0, y0, x1, y1 = key_line["box"]
    h = y1 - y0
    right = [line for line in lines if line is not key_line and line["box"][0] > x1
             and abs((line["box"][1] + line["box"][3]) / 2 - (y0 + y1) / 2) < h]
    below = [line for line in lines if line is not key_line and 0 < line["box"][1] - y1 < 2.5 * h
             and abs(line["box"][0] - x0) < 3 * h]
    return min(right, key=lambda v: v["box"][0], default=None) or min(below, key=lambda v: v["box"][1], default=None)


def _key_in(text: str) -> Optional[re.Match]:
    return SECRET_KEY.search(text) or FLIPPED_KEY.search(text) or STUCK_KEY.search(text)


def _alnum(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "", text)


SHAPED = ("serial", "imei")  # kinds whose value must look like one; names, accounts and addresses are any text


def _value_enough(kind: str, text: str) -> bool:
    """A serial's value has 5 letters and digits and a digit (or 8 capitals); a name, account or address is any
    text of 2 letters or digits."""
    a = _alnum(text)
    if kind not in SHAPED:
        return len(a) >= 2 or "@" in text
    return len(a) >= SERIAL_MIN and (any(c.isdigit() for c in a) or (len(a) >= 8 and text == text.upper()))


def _quad(line: dict) -> np.ndarray:
    if "quad" in line:
        return np.asarray(line["quad"], np.float64)
    x0, y0, x1, y1 = line["box"]
    return np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], np.float64)


def _direction(line: dict) -> tuple[float, float]:
    """The angle the text runs at (-90..90 degrees) and its length."""
    q = _quad(line)
    a, b = q[1] - q[0], q[2] - q[1]
    e = a if np.linalg.norm(a) >= np.linalg.norm(b) else b
    return ((np.degrees(np.arctan2(e[1], e[0])) + 90) % 180) - 90, float(np.linalg.norm(e))


def _text_angle(key: dict, lines: list[dict]) -> float:
    """The key's text direction, from the lines near its angle (weighted by length): a short key alone tilts."""
    k = _direction(key)[0]
    near = []
    for line in lines:
        if len(line["text"]) > 2:
            a, length = _direction(line)
            a = k + ((a - k + 90) % 180 - 90)
            if abs(a - k) < 15:
                near.append((a, length))
    near = sorted(near) or [(k, 1.0)]
    weights = np.cumsum([w for _, w in near])
    return near[int(np.searchsorted(weights, weights[-1] / 2))][0]


def _key_values(key: dict, lines: list[dict], first_gap: float = float("inf")) -> list[dict]:
    """The pieces that may hold a key's value: {"right": pieces in its row, "below": the row under it, "gap": the
    first right piece's distance in line heights}. Measured along the text, so turned labels work; text running up
    or down the photo is tried both ways."""
    angle = np.radians(_text_angle(key, lines))
    out = []
    for sign in ((1, -1) if abs(np.degrees(angle)) > 45 else (1,)):
        u = sign * np.array([np.cos(angle), np.sin(angle)])  # along the text
        v = np.array([-u[1], u[0]])  # down the text

        def span(line):
            q = _quad(line)
            a, b = q @ u, q @ v
            return a.min(), a.max(), b.min(), b.max()

        k = span(key)
        h = k[3] - k[2]
        others = [(span(line), line) for line in lines if line is not key]

        def same_row(a, b):
            return min(a[3], b[3]) - max(a[2], b[2]) >= SAME_ROW * min(a[3] - a[2], b[3] - b[2])

        def other_field(line):
            return OTHER_KEY.search(line["text"]) or SECRET_KEY.match(line["text"].strip())

        def row_from(start, first_gap):
            """Pieces to the right of start in its row, left to right, while close; never past another field."""
            got: list[tuple] = []
            cur, limit = start, first_gap
            while True:
                nexts = [(s, line) for s, line in others if same_row(cur, s) and s[1] > cur[1] + 0.1 * h
                         and s[0] - cur[1] <= limit * h and s[0] >= cur[0] and all(line is not g for _, g in got)]
                if not nexts:
                    return got
                s, line = min(nexts, key=lambda x: x[0][0])
                if other_field(line):
                    return got
                got.append((s, line))
                cur, limit = (cur[0], max(cur[1], s[1]), s[2], s[3]), NEXT_GAP

        right = row_from(k, first_gap)
        below: list[tuple] = []
        under = [(s, line) for s, line in others
                 if 0 < (s[2] + s[3] - k[2] - k[3]) / 2 <= BELOW * h and not same_row(k, s) and abs(s[0] - k[0]) < 3 * h
                 and not other_field(line)
                 and not (min(s[1], k[1]) - max(s[0], k[0]) > 0.6 * min(s[1] - s[0], k[1] - k[0]) and same_row(k, s))]
        if under:
            first = min(under, key=lambda x: x[0][2])
            below = [first] + row_from(first[0], NEXT_GAP)
        out.append({"right": [line for _, line in right], "below": [line for _, line in below],
                    "gap": (right[0][0][0] - k[1]) / h if right else None})
    return out


INK_CONTRAST = 60  # grey levels between print and the label under it
LABEL_CHANGE = 40  # the label's own grey changes this much where it ends


WIDE_GAP = 2.5  # line heights: print this far on after a gap may still be the serial's (spaced pieces): covered, check


def _label_grey(gray: np.ndarray, box: list[int]) -> tuple[int, bool]:
    """The grey of the label (or screen) under a line, and whether it is lighter than the print: the median of a
    thin ring just around the line's box, which is label whatever colour the print is (white on a dark screen too)."""
    x0, y0, x1, y1 = (int(v) for v in box)
    m = max(2, (y1 - y0) // 6)
    H, W = gray.shape
    outer = gray[max(0, y0 - m):min(H, y1 + m), max(0, x0 - m):min(W, x1 + m)].astype(np.int16)
    inner = np.zeros(outer.shape, bool)
    inner[y0 - max(0, y0 - m):y0 - max(0, y0 - m) + max(0, y1 - y0), x0 - max(0, x0 - m):x0 - max(0, x0 - m) + max(0, x1 - x0)] = True
    ring = outer[~inner]
    if ring.size == 0:
        ring = outer.ravel()
    if ring.size == 0:
        return 255, True
    label = int(np.median(ring))
    ink = outer[inner][np.abs(outer[inner] - label) > INK_CONTRAST // 2]
    light = bool(ink.mean() < label) if ink.size else label >= 128
    return label, light


def _column_grey(column: np.ndarray, light: bool) -> int:
    """A column's label grey: its lightest part on a light label, its darkest on a dark one (print is the rest)."""
    return int(np.percentile(column, 90 if light else 10))


def _same_label(gray: np.ndarray, box: list[int], height: float, x_end: int) -> bool:
    """The label under a line goes on, right of it, to x_end: its grey never gone for a line height."""
    x0, y0, x1, y1 = box
    band = gray[max(0, y0):max(y0 + 1, y1)].astype(np.int16)
    label, light = _label_grey(gray, box)
    off = 0
    for x in range(x1, min(x_end, band.shape[1])):
        off = off + 1 if abs(_column_grey(band[:, x], light) - label) > LABEL_CHANGE else 0
        if off > height:
            return False
    return True


def _print_between(gray: np.ndarray, box: list[int], x_end: int) -> bool:
    """Print on the label in a line's row between its box and x_end: the middle of a serial the reader missed."""
    x0, y0, x1, y1 = box
    band = gray[max(0, y0):max(y0 + 1, y1)].astype(np.int16)
    label, _ = _label_grey(gray, box)
    between = band[:, x1:max(x1, min(x_end, band.shape[1]))]
    return bool(between.size) and bool((np.abs(between - label) > INK_CONTRAST).any(axis=0).sum() >= 2)


def _ink_end(gray: np.ndarray, box: list[int], height: float, stops: list[int]) -> tuple[int, bool]:
    """Where the print in a line's row ends, right of its box, and whether that end was found: a gap after the
    print, or the label's edge with no print beyond it. Not found: the next field, the photo's edge, 40 line
    heights, or print too faint to tell from the label. The reader often leaves out the end of a serial (SN 31B7Z0…
    on a clean label) or all of it."""
    x0, y0, x1, y1 = box
    band = gray[max(0, y0):max(y0 + 1, y1)].astype(np.int16)
    if band.size == 0 or x1 >= band.shape[1]:
        return x1, False
    label, light = _label_grey(gray, box)  # the label's grey, around the line
    own = int(np.abs(band[:, max(0, x0):x1] - label).max(initial=0))  # how far the print read stands out
    contrast = max(12, min(INK_CONTRAST, own // 2))  # faint print on a grey label is followed too...
    sure = own >= INK_CONTRAST  # ...but its end is never "found": the seller checks
    last, limit = x1, min(band.shape[1], int(x1 + 40 * height), *[s for s in stops if s > x1])
    off, gap, wide = 0, NEXT_GAP, False
    x = x1
    while x < limit:
        column = band[:, x]
        # off the label: its grey gone for half a line height (one column may be all ink: an l or a 1)
        off = off + 1 if abs(_column_grey(column, light) - label) > LABEL_CHANGE else 0
        if off > height / 2:
            after = band[:, x - off + 1:min(band.shape[1], int(x + 2 * height))]
            new = int(np.percentile(after, 90 if light else 10))
            if (np.abs(after - new) > contrast).any(axis=0).sum() >= 2:
                label, off = new, 0  # a shadow or glare edge: print goes on against the new grey
            else:
                return min(last, x - off + 1), sure and not wide
        elif (np.abs(column - label) > contrast).any():
            last, gap = x + 1, NEXT_GAP
        elif x - last > gap * height:
            ahead = band[:, x:min(limit, int(last + WIDE_GAP * height))]
            if gap == NEXT_GAP and ahead.size and (np.abs(ahead - label) > contrast).any(axis=0).sum() >= 2:
                gap, wide = WIDE_GAP, True  # more print a little further on: a piece of it, spaced wide
            else:
                return last, sure and not wide
        x += 1
    return last, False


def _text_of(lines: list[dict]) -> str:
    return "".join(_alnum(line["text"]) for line in lines)


def barcodes(rgb: np.ndarray) -> list[list[int]]:
    """Regions of dense parallel bars, either way round: on labels these hold the serial."""
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    found = []
    for gx, gy in ((1, 0), (0, 1)):
        a = cv2.convertScaleAbs(cv2.Sobel(gray, cv2.CV_32F, gx, gy, ksize=-1))
        b = cv2.convertScaleAbs(cv2.Sobel(gray, cv2.CV_32F, gy, gx, ksize=-1))
        diff = cv2.blur(cv2.subtract(a, b), (9, 9))
        _, th = cv2.threshold(diff, 120, 255, cv2.THRESH_BINARY)
        k = cv2.getStructuringElement(cv2.MORPH_RECT, (21, 7) if gx else (7, 21))
        th = cv2.dilate(cv2.erode(cv2.morphologyEx(th, cv2.MORPH_CLOSE, k), None, iterations=3), None, iterations=3)
        for c in cv2.findContours(th, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
            x, y, w, h = cv2.boundingRect(c)
            long_, short = (w, h) if gx else (h, w)
            if long_ >= 40 and short >= 10 and long_ >= 1.5 * short and w * h < 0.05 * gray.size \
                    and _bars(gray[y:y + h, x:x + w], across_x=bool(gx)):
                found.append([x, y, x + w, y + h])
    return found


BARCODE_PAD = 0.25  # of a found barcode's shorter side, all round: the found box stops short of the bars' ends
# Habibi's finder B13 (bars_b13.py): tells bars from print, vents and fins, at any angle. Off until its run on real
# barcode photos ("b13" turns it on); then barcodes() alone, as before
BARCODE_FINDER = os.environ.get("STUDIO_BARCODE_FINDER", "") == "b13"
BARCODE_SECONDS = 6.0  # it takes about 0.3 s (3.1 s at most on the Mac); past this, today's covers and "check"
BARCODE_SIDE = 1920  # it looks at the photo this size at most
_finder = ThreadPoolExecutor(max_workers=1, thread_name_prefix="barcodes")
_finding: Optional[Future] = None  # a look that ran past its time goes on here: the next one doesn't wait for it


def _corners_box(r: tuple, scale: float, size: tuple[int, int]) -> list[int]:
    """The photo's box around a finder result (centre x, centre y, length, height, angle), at the photo's size."""
    pts = cv2.boxPoints(((r[0], r[1]), (r[2], r[3]), r[4])) / scale
    return [max(0, int(pts[:, 0].min())), max(0, int(pts[:, 1].min())), min(size[0], int(np.ceil(pts[:, 0].max()))),
            min(size[1], int(np.ceil(pts[:, 1].max())))]


def barcode_covers(rgb: np.ndarray, lines: list[dict]) -> tuple[list[dict], bool]:
    """The barcode covers (without ids) and whether the seller should check. barcodes() alone: every one covered,
    and check. With the finder: sure ones covered (its padding); unsure ones say check, and stay covered if
    barcodes() found them too (the app doesn't show check yet: a bar covered today is never left readable), else are
    offered; none found says nothing (it may still have missed one). Too slow, busy or failed: barcodes() alone."""
    global _finding
    size = (rgb.shape[1], rgb.shape[0])
    old = barcodes(rgb)
    today = [{"kind": "barcode", "conf": "medium", "why": "a barcode", "box": _barcode_cover(b, size),
              "line_height": None, "apply": True} for b in old]
    if not BARCODE_FINDER:
        return today, bool(today)
    from backend.services import bars_b13

    scale = min(1.0, BARCODE_SIDE / max(size))
    small = rgb if scale == 1.0 else cv2.resize(rgb, (max(1, round(size[0] * scale)), max(1, round(size[1] * scale))),
                                                interpolation=cv2.INTER_AREA)

    def scaled(line: dict) -> dict:
        out = {**line, "box": [v * scale for v in line["box"]]}
        if line.get("quad") is not None:
            out["quad"] = [[x * scale, y * scale] for x, y in line["quad"]]
        return out

    old_small = [[round(v * scale) for v in b] for b in old]
    if _finding is not None and not _finding.done():
        logger.warning("barcode finder: the last look is still running; barcodes() alone")
        return today, True
    _finding = _finder.submit(bars_b13.find, small, [scaled(line) for line in lines], old_small)
    try:
        sure, maybe = _finding.result(timeout=BARCODE_SECONDS)
    except FutureTimeout:
        logger.warning("barcode finder: over %.0f s; barcodes() alone", BARCODE_SECONDS)
        return today, True
    except Exception:
        logger.exception("barcode finder failed; barcodes() alone")
        return today, True
    covers = [{"kind": "barcode", "conf": "high", "why": "a barcode", "box": _corners_box(r, scale, size),
               "line_height": None, "apply": True} for r in sure]
    for r in maybe:
        # one of barcodes()'s own boxes (unpadded, upright): padded as today's are
        mine = next((b for b, s in zip(old, old_small) if r[4] == 0.0 and abs(r[0] - (s[0] + s[2]) / 2) < 1
                     and abs(r[1] - (s[1] + s[3]) / 2) < 1), None)
        if mine:  # covered as today
            covers.append({"kind": "barcode", "conf": "medium", "why": "a barcode", "box": _barcode_cover(mine, size),
                           "line_height": None, "apply": True})
        else:
            covers.append({"kind": "barcode", "conf": "medium", "why": "may be a barcode",
                           "box": _corners_box(r, scale, size), "line_height": None, "apply": False})
    return covers, bool(maybe)


def _barcode_cover(box: list[int], size: tuple[int, int]) -> list[int]:
    pad = BARCODE_PAD * min(box[2] - box[0], box[3] - box[1])
    return [max(0, int(box[0] - pad)), max(0, int(box[1] - pad)), min(size[0], int(np.ceil(box[2] + pad))),
            min(size[1], int(np.ceil(box[3] + pad)))]


def _bars(patch: np.ndarray, across_x: bool) -> bool:
    """Real bars: the same stripe pattern at both ends of the bars, with many dark-light changes."""
    if not across_x:
        patch = patch.T
    h = patch.shape[0]
    if h < 10:
        return False
    _, bw = cv2.threshold(patch, 0, 1, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    a, b = bw[: h // 3].mean(axis=0), bw[-(h // 3):].mean(axis=0)
    changes = int(np.abs(np.diff((bw[h // 2] > 0).astype(np.int8))).sum())
    if a.std() < 0.05 or b.std() < 0.05:
        return False
    return changes >= 16 and float(np.corrcoef(a, b)[0, 1]) > 0.6


def normalised(value: str) -> str:
    """What a serial is, whoever typed it: letters and digits only, upper case."""
    return re.sub(r"[^A-Z0-9@.]", "", value.upper())


def keyed_hash(secret: bytes, value: str) -> str:
    return hmac.new(secret, normalised(value).encode(), hashlib.sha256).hexdigest()


def _padded(box: list[int], line_height: float, share: float, size: tuple[int, int]) -> list[int]:
    w, h = size
    pad = line_height * share
    return [max(0, int(box[0] - pad)), max(0, int(box[1] - pad)), min(w, int(np.ceil(box[2] + pad))),
            min(h, int(np.ceil(box[3] + pad)))]


def analyse(lines: list[dict], rgb: Optional[np.ndarray], secret: bytes, screen: bool = False) -> tuple[dict, list[str]]:
    """{"brand", "model", "cover", "screen"} for the API, and the keyed hashes of what was covered. Never the text of
    a covered line."""
    size = (rgb.shape[1], rgb.shape[0]) if rgb is not None else (10 ** 6, 10 ** 6)
    readable = [line for line in lines if line["conf"] >= READ_MIN]
    brand, best = None, 0.0
    for line in readable:
        for b in BRANDS:
            if re.search(r"(?<![A-Za-z])" + re.escape(b).replace(r"\ ", r"\s?") + r"(?![a-z])", line["text"], re.I):
                height = line["box"][3] - line["box"][1]
                if height * line["conf"] > best:
                    best, brand = height * line["conf"], {"value": PARENT.get(b, b), "conf": line["conf"]}
    model = None
    for line in readable:
        key = line["text"].strip().rstrip(":").lower()
        if key == "brand":
            v = _value_of(line, readable)
            if v and any(v["text"].lower() == b.lower() for b in BRANDS):
                brand, best = {"value": PARENT.get(v["text"], v["text"]), "conf": v["conf"]}, 1e9
        if model is None and key in ("model", "model name", "model number"):
            v = _value_of(line, readable)
            if v:
                value, corrected = tidy_model(v["text"])
                model = {"value": value, "conf": v["conf"], "source": "screen", "keyed": True, "corrected": corrected,
                         "box": v["box"], "turned": bool(v.get("turned"))}
        m = MODEL_KEY.search(line["text"])
        if model is None and m and not re.search(r"ADAPTER|BLUETOOTH|USE ONLY", line["text"], re.I):
            value, corrected = tidy_model(m.group(1).strip())
            model = {"value": value, "conf": line["conf"], "source": "label", "keyed": True, "corrected": corrected,
                     "box": line["box"], "turned": bool(line.get("turned"))}
    if model is None:
        for line in readable:
            m = APPLE_MODEL.search(line["text"])
            if m:
                model = {"value": m.group(0), "conf": line["conf"], "source": "label", "keyed": True,
                         "corrected": False, "box": line["box"], "turned": bool(line.get("turned"))}
                break

    cover: list[dict] = []
    hashes: list[str] = []
    done: set[int] = set()  # lines already covered, as a key's value

    def add(kind: str, line: dict, why: str, conf: str, value: Optional[str] = None) -> None:
        if id(line) in done:
            return
        done.add(id(line))
        cover.append({"id": f"c{len(cover) + 1}", "kind": kind, "conf": conf, "why": why,
                      "box": _padded(line["box"], line["line_height"], COVER_PAD, size),
                      "line_height": line["line_height"], "apply": conf == "high" or kind == "barcode"})
        if value and normalised(value):
            hashes.append(keyed_hash(secret, value))

    def add_union(kind: str, parts: list[dict], why: str, value: str) -> tuple[bool, bool]:
        """One cover over a key and its value's pieces (on a label the key too: privacy first, a part number
        sharing the key's box is hidden with it). Never outside those pieces' boxes, but for the padding and the
        print the reader left out. Returns (check, extended): check unless the end of the print was followed and
        found (names: never); extended if that print went on past the pieces."""
        for p in parts:
            done.add(id(p))
        boxes = np.array([p["box"] for p in parts])
        raw = [int(v) for v in (*boxes[:, :2].min(0), *boxes[:, 2:].max(0))]
        height = max(p["line_height"] for p in parts if len(p["text"]) > 2 or p is parts[0])
        last = max(parts, key=lambda p: p["box"][2])
        found = extended = False
        stops: list[int] = []
        if gray is not None and abs(_text_angle(parts[0], lines)) < 10:  # upright print: the row's unread end too
            row = [o for o in lines if o is not last and min(o["box"][3], last["box"][3]) - max(o["box"][1], last["box"][1])
                   >= SAME_ROW * (last["box"][3] - last["box"][1])]
            # The next field's start, also when its box touches the last piece's (the reader's boxes overlap)
            stops = [o["box"][0] for o in row if o["box"][0] > last["box"][0]
                     and (OTHER_KEY.search(o["text"]) or SECRET_KEY.match(o["text"].strip()))]
            end, found = _ink_end(gray, last["box"], last["line_height"], stops)
            found = found and abs(_text_angle(parts[0], lines)) <= 2  # a tilted row may run off its line
            extended = end - last["box"][2] > height
            raw[2] = max(raw[2], end)
            if stops and raw[0] < min(stops) < raw[2]:
                raw[2] = min(stops)
        box = _padded(raw, min(height, raw[2] - raw[0], raw[3] - raw[1]), COVER_PAD, size)
        if gray is not None and stops and raw[0] < min(stops) < box[2]:
            box[2] = min(stops)  # the padding doesn't reach into the next field either
        # The padding never reaches into a line above or below that stays readable (a part number a couple of
        # px from the serial): clipped there, never inside the pieces themselves
        for o in lines:
            if id(o) in done or min(o["box"][2], box[2]) <= max(o["box"][0], box[0]):
                continue
            if o["box"][3] <= raw[1] + 2 and o["box"][3] > box[1]:
                box[1] = min(raw[1], o["box"][3])
            elif o["box"][1] >= raw[3] - 2 and o["box"][1] < box[3]:
                box[3] = max(raw[3], o["box"][1])
        cover.append({"id": f"c{len(cover) + 1}", "kind": kind, "conf": "high", "why": why, "box": box,
                      "line_height": height, "apply": True})
        if value and normalised(value):
            hashes.append(keyed_hash(secret, value))
        return kind in SHAPED and not found, extended

    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY) if rgb is not None else None
    key_alone = False
    model_values = {id(v) for key_line in lines if key_line["text"].strip().rstrip(":").lower() in (
        "model", "model name", "model number") and (v := _value_of(key_line, lines))}
    for line in lines:  # every line, however well read: for covering, recall counts
        if id(line) in done:
            continue
        text = line["text"]
        key = text.strip().rstrip(":").lower()
        k = _key_in(text)
        if k or key in NAME_KEYS:
            kind = "serial" if k and k.re is not SECRET_KEY else _kind_of_key(text)
            shaped = kind in SHAPED
            after = text[k.end():] if k else ""
            stop = OTHER_KEY_INSIDE.search(after) if shaped else None  # a part number in the box stays apart
            own = after[:stop.start()] if stop else after  # the value read in the key's own box
            own = SECRET_KEY.sub("", own).strip(" ()[]:：#.")  # not a second key word: "Network name (SSID)"
            order_value = bool(k and re.search(r"ORDER", k.group(0), re.I) and ORDER_VALUE.fullmatch(own))
            if k and re.search(r"ORDER", k.group(0), re.I) and own and (order_value or not re.search(r"\d", own)):
                # A word, bracket or letters-only value after an order key: in its own piece (ABCQWE), or the next
                # pieces or the row below if they're like one; the word ("Customer", "(web)") is no value. Nothing
                # like one: check, and never the print followed on (it may be a product's name). A plain key (only
                # dots or colons after it) is any other key's
                own_value = order_value or (bool(re.search(r"\d", own)) and _value_enough(kind, own))
                took = []
                for found in _key_values(line, lines):
                    right = found["right"]
                    if right and (found["gap"] or 0) > (NEXT_GAP if own_value else FIRST_GAP) and (
                            own_value or gray is not None and not _same_label(
                                gray, line["box"], line["line_height"], right[0]["box"][0])):
                        right = []
                    if own_value:  # the rest of it in the next pieces ("Order No. 4821" "3377")
                        took = [right if right and _order_like(right, model, brand) else []]
                    else:
                        took = [p for p in (right, found["below"]) if p and _order_like(p, model, brand)][:1]
                    if took:
                        break
                if own_value and not took:
                    took = [[]]
                if not took:
                    key_alone = True
                    continue
            else:
                # A name or account in the key's own line: the whole line, as before
                took = [[]] if not shaped and len(_alnum(own)) >= 4 else []
                rejected = False  # a far-right value that wasn't one: a name's row below is never taken instead
                for found in _key_values(line, lines):
                    if took and not shaped:
                        break
                    right = [] if stop else found["right"]
                    far = (found["gap"] or 0) > FIRST_GAP
                    if far and not (_value_enough(kind, _text_of(right)) and (
                            gray is None or _same_label(gray, line["box"], line["line_height"], right[0]["box"][0]))):
                        right, rejected = [], True  # far, and not a value by itself or not on the same label: a scrap
                    if _value_enough(kind, own + _text_of(right)):
                        took.append(right)
                    if not (rejected and not shaped) and not _value_enough(kind, own) and _value_enough(
                            kind, _text_of(found["below"])) and (
                            not _value_enough(kind, own + _text_of(right)) or (shaped and (found["gap"] or 0) > NEXT_GAP)):
                        took.append(found["below"])
                if not took and (_value_enough(kind, own) or order_value):
                    took = [[]]
                if not took and gray is not None and shaped:
                    # Nothing read that is like its value: cover the key's row as far as its print goes, and say check
                    _, extended = add_union(kind, [line], f"{kind} next to its label (not read)", "")
                    if extended or _alnum(own):  # its print followed on, or a start of it read in the key's box
                        key_alone = True
                        continue
                    cover.pop()
                    done.discard(id(line))
                if not took:
                    key_alone = True  # a key with nothing like its value: the seller is told to check
            for pieces in took:
                # A value in its own column (a settings screen's far right, or "Hide screen"): the key's words
                # ("Serial Number") aren't secret, only the value is covered
                far = bool(pieces) and pieces[0]["box"][0] - line["box"][2] > FIRST_GAP * line["line_height"]
                apart = bool(pieces) and (screen or (far and (gray is None or not _print_between(
                    gray, line["box"], pieces[0]["box"][0]))))
                parts = pieces if apart or (pieces and not shaped) else [line, *pieces]  # a name's key stays readable
                check, _ = add_union(kind, parts, f"{kind} on a label" if not pieces else f"{kind} next to its label",
                                     own.strip(" :：#.") + " ".join(p["text"] for p in pieces))
                key_alone = key_alone or check  # unless the end of its print was found, the seller checks
            continue
        number = NUMBER_KEY.search(text)
        if number and len(re.sub(r"\D", "", number.group(1))) >= 5 and not NOT_SECRET.search(text) \
                and not MODEL_KEY.search(text) and not NOT_NUMBER_KEY.search(text[:number.start()]):
            add("serial", line, "a number after No.", "high", number.group(1))
            continue
        digits = re.sub(r"[\s-]", "", text)
        if mac := MAC_ADDRESS.search(text):
            add("address", line, "a Wi-Fi, Bluetooth or network address", "high", mac.group(0))
        elif re.fullmatch(r"\d{15}", digits) and luhn_ok(digits):
            add("imei", line, "15 digits with an IMEI check digit", "high", digits)
        elif re.search(r"\b\w+['’]s\s+(?:phone|iphone|ipad|mac|macbook|galaxy|pixel|laptop|pc|switch|watch)\b", text, re.I):
            add("name", line, "someone's device name", "high", text)
        elif USER_PATH.search(text):
            add("name", line, "a user name in a file path", "high", USER_PATH.search(text).group(0))
        elif EMAIL.search(text) or PHONE.search(text):
            add("contact", line, "an email address or phone number", "high", text)
        elif not NOT_SECRET.search(text) and any(looks_like_serial(t) for t in re.findall(r"[A-Za-z0-9][A-Za-z0-9\-/]*", text)) \
                and not (model and normalised(text) == normalised(model["value"])) and id(line) not in model_values:
            add("serial-like", line, "looks like a serial number", "medium", text)
        elif not NOT_SECRET.search(text) and (spaced := SPACED_SERIAL.search(text)) and not (
                model and normalised(spaced.group(0)) == normalised(model["value"])):
            add("serial-like", line, "check for serial numbers", "medium", spaced.group(0))
    barcode_check = False
    if rgb is not None:
        found, barcode_check = barcode_covers(rgb, lines)
        cover += [{"id": f"c{len(cover) + i + 1}", **c} for i, c in enumerate(found)]
    # Serials are never offered as a model: not one of the covered values, and a model's shape
    if model and (keyed_hash(secret, model["value"]) in hashes or not MODEL_SHAPE.fullmatch(model["value"])):
        model = None
    if model:
        model["suggest"] = (model["conf"] >= SUGGEST_MIN and model["keyed"] and not model["corrected"]
                            and not model["turned"])
    screen_boxes = []
    if screen:
        screen_boxes = [{"box": _padded(line["box"], line["line_height"], 0.5, size), "conf": line["conf"],
                         "line_height": line["line_height"]} for line in lines]
    summary = {"lines": len(readable),
               "personal": any(c["apply"] and c["kind"] in ("name", "contact", "address") for c in cover),
               # Something may be a serial that wasn't covered: the line says "check", never "clear"
               "check_serials": key_alone or any(c["kind"] == "serial-like" and not c["apply"] for c in cover)
               # barcodes() alone: its cover may leave part of the bars open, and a barcode often holds the
               # serial. The finder: one it isn't sure of
               or barcode_check}
    return {"brand": brand, "model": model, "cover": cover, "screen": screen_boxes, "summary": summary,
            "unread": unread_regions(lines, size)}, hashes


UNREAD_LINES = 2  # a region needs this many badly read lines: one is often a scratch or a logo


def unread_regions(lines: list[dict], size: tuple[int, int]) -> list[dict]:
    """Where text was found but not read well (a blurry or angled label): lines read under READ_MIN, grouped when
    within two line heights of each other. Largest first. The app says "We couldn't check it for serials"."""
    bad = [line for line in lines if line["conf"] < READ_MIN]
    groups: list[list[dict]] = []
    for line in bad:
        near = [g for g in groups if any(_close(line, other) for other in g)]
        merged = [line] + [other for g in near for other in g]
        groups = [g for g in groups if not any(g is n for n in near)] + [merged]
    regions = []
    for group in groups:
        if len(group) < UNREAD_LINES:
            continue
        box = [min(g["box"][0] for g in group), min(g["box"][1] for g in group),
               max(g["box"][2] for g in group), max(g["box"][3] for g in group)]
        height = max(g["line_height"] for g in group)
        regions.append({"box": _padded(box, height, 0.5, size), "lines": len(group)})
    return sorted(regions, key=lambda r: -(r["box"][2] - r["box"][0]) * (r["box"][3] - r["box"][1]))


def _close(a: dict, b: dict) -> bool:
    gap = 2 * max(a["line_height"], b["line_height"])
    return (a["box"][0] - gap <= b["box"][2] and b["box"][0] - gap <= a["box"][2]
            and a["box"][1] - gap <= b["box"][3] and b["box"][1] - gap <= a["box"][3])


def install_secret(root: Path) -> bytes:
    """The per-install key of the hashes: made once, readable only by this user."""
    path = root / "text-secret"
    if not path.exists():
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(secrets.token_bytes(32))
    return path.read_bytes()
