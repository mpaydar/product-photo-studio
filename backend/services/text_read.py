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
                            int(np.ceil(q[:, 1].max()))]})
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
SECRET_KEY = re.compile(r"\b(?:S/?N|SERIAL(?:\s*(?:NO|NUMBER))?|SERVICE\s*TAG|IMEI\d?|MEID|ESN|EID|DS/N|DEVICE\s*NAME|"
                        r"EXPRESS\s*SERVICE|ICCID|MAC(?:\s*ADDRESS)?|WI-?FI\s*ADDRESS|BLUETOOTH\s*ADDRESS|APPLE\s*ID|"
                        r"GAMERTAG|ACCOUNT|COMPUTER\s*NAME|USER\s*NAME)\b", re.I)
NAME_KEYS = {"name", "device name", "phone name", "owner", "about name"}
NOT_SECRET = re.compile(r"\b(?:FCC|IC|P/N|PN|CMII|REF|ICES|ETA|ANATEL|NOM|BLUETOOTH MODEL|MODEL|TYPE|RATING|INPUT|"
                        r"PAT|PATENT|LBL|REN|CE\d|E\d{6}|LR\d)\b", re.I)
# A number after "No." on a plate is its serial: No. 004732, № 12345, Nr. 4711-22, N 51836 27 (5+ digits)
NUMBER_KEY = re.compile(r"(?<![A-Za-z0-9])(?:No\.?|NO\.?|№|Nr\.?|NR\.?|N(?=\s))\s*[:#]?\s*(\d[\d \-]{3,}\d)(?![\dA-Za-z])")
# Capital letters, a space, then a long run of digits (Y 0274519): often a serial, not sure enough to cover
SPACED_SERIAL = re.compile(r"(?<![A-Za-z0-9])[A-Z]{1,3} \d{6,12}(?![\dA-Za-z])")
USER_PATH = re.compile(r"[A-Z]:\\{1,2}Users\\{1,2}[^\\\s]+", re.I)  # C:\Users\alex\battery-report.html
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
PHONE = re.compile(r"(?<![\d])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)")


def _kind_of_key(text: str) -> str:
    t = text.upper()
    if re.search(r"IMEI|MEID|ESN|ICCID|\bEID\b", t):
        return "imei"
    if re.search(r"NAME|APPLE\s*ID|GAMERTAG|ACCOUNT|OWNER", t):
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
    return letters >= 2 and digits >= 3 and t.upper() == t and not re.search(r"[VWAHZ]$", t)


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

    for line in lines:  # every line, however well read: for covering, recall counts
        if id(line) in done:
            continue
        text = line["text"]
        key = text.strip().rstrip(":").lower()
        k = SECRET_KEY.search(text)
        if k or key in NAME_KEYS:
            kind = _kind_of_key(text)
            rest = text[k.end():].strip(" :：#.") if k and k.start() == 0 else ("" if not k else text)
            if rest and re.search(r"[A-Z0-9]{4}", rest, re.I):
                add(kind, line, f"{kind} on a label", "high", rest)
            else:  # the key alone: its value is next to it or under it
                v = _value_of(line, lines)
                if v:
                    add(kind, v, f"{kind} next to its label", "high", v["text"])
            continue
        number = NUMBER_KEY.search(text)
        if number and len(re.sub(r"\D", "", number.group(1))) >= 5 and not NOT_SECRET.search(text) \
                and not MODEL_KEY.search(text):
            add("serial", line, "a number after No.", "high", number.group(1))
            continue
        digits = re.sub(r"[\s-]", "", text)
        if re.fullmatch(r"\d{15}", digits) and luhn_ok(digits):
            add("imei", line, "15 digits with an IMEI check digit", "high", digits)
        elif re.search(r"\b\w+['’]s\s+(?:phone|iphone|ipad|mac|macbook|galaxy|pixel|laptop|pc|switch|watch)\b", text, re.I):
            add("name", line, "someone's device name", "high", text)
        elif USER_PATH.search(text):
            add("name", line, "a user name in a file path", "high", USER_PATH.search(text).group(0))
        elif EMAIL.search(text) or PHONE.search(text):
            add("contact", line, "an email address or phone number", "high", text)
        elif not NOT_SECRET.search(text) and any(looks_like_serial(t) for t in re.findall(r"[A-Za-z0-9][A-Za-z0-9\-/]*", text)):
            add("serial-like", line, "looks like a serial number", "medium", text)
        elif not NOT_SECRET.search(text) and (spaced := SPACED_SERIAL.search(text)) and not (
                model and normalised(spaced.group(0)) == normalised(model["value"])):
            add("serial-like", line, "check for serial numbers", "medium", spaced.group(0))
    if rgb is not None:
        for b in barcodes(rgb):
            cover.append({"id": f"c{len(cover) + 1}", "kind": "barcode", "conf": "medium", "why": "a barcode",
                          "box": b, "line_height": None, "apply": True})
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
               "check_serials": any(c["kind"] == "serial-like" and not c["apply"] for c in cover)}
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
