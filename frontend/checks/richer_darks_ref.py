"""Reference for "Richer darks" (frontend/src/editor/richerDarks.ts), for the server render to copy.

Writes frontend/src/editor/richerDarks.vectors.json: the 256-entry table and RGBA cases with expected output.
Run: python3 -I frontend/checks/richer_darks_ref.py
"""
import json, math, os

def table():
    out = []
    for value in range(256):
        lowered = max(0.0, (value / 255 - 0.05) / 0.95)
        v = (lowered - 0.5) * 1.1 + 0.5
        out.append(math.floor(max(0.0, min(1.0, v)) * 255 + 0.5))
    return out

T = table()
ITEM_ALPHA, SPAN, WINDOW = 128, 2, 25

def apply(data, w, h):
    """data: flat RGBA bytes (not premultiplied), changed copy returned; alpha unchanged."""
    item = [1 if data[i * 4 + 3] >= ITEM_ALPHA else 0 for i in range(w * h)]
    out = list(data)
    for y in range(h):
        for x in range(w):
            s = sum(item[j * w + i] for j in range(max(0, y - SPAN), min(h - 1, y + SPAN) + 1)
                    for i in range(max(0, x - SPAN), min(w - 1, x + SPAN) + 1))
            if s == 0:
                continue
            p = (y * w + x) * 4
            for c in range(3):
                v = data[p + c]
                out[p + c] = (v * (WINDOW - s) + T[v] * s + 12) // WINDOW
    return out

def lifted_blacks(data):
    full = 10000 * 255
    lumas = sorted(2126 * data[p] + 7152 * data[p + 1] + 722 * data[p + 2] for p in range(0, len(data), 4) if data[p + 3] >= 250)
    if len(lumas) < 1000:
        return False
    at = lambda q: lumas[math.floor(q * (len(lumas) - 1))]
    return at(0.5) < 0.3 * full and at(0.05) > 0.09 * full and at(0.95) - at(0.05) < 0.65 * full

def lcg(seed):
    while True:
        seed = (seed * 1103515245 + 12345) % 2**31
        yield seed >> 16

def case(name, w, h, seed, alpha):
    r = lcg(seed)
    data = []
    for y in range(h):
        for x in range(w):
            data += [next(r) % 256, next(r) % 256, next(r) % 256, alpha(x, y, next(r))]
    return {"name": name, "width": w, "height": h, "input": data, "output": apply(data, w, h)}

cases = [
    case("all item", 6, 5, 1, lambda x, y, n: 255),
    case("no item", 6, 5, 2, lambda x, y, n: 0),
    case("disc with a soft edge", 13, 11, 3, lambda x, y, n: max(0, min(255, int(255 - 60 * (math.hypot(x - 6, y - 5) - 3))))),
    case("random alpha", 9, 7, 4, lambda x, y, n: n % 256),
    case("one row", 10, 1, 5, lambda x, y, n: 255 if 3 <= x <= 6 else 0),
]

def flat(w, h, rgb):
    return [v for _ in range(w * h) for v in (*rgb, 255)]

triggers = [
    {"name": "hazy dark grey (fires)", "input": flat(40, 30, (60, 60, 60)), "fires": lifted_blacks(flat(40, 30, (60, 60, 60)))},
    {"name": "true black (p5 too low)", "input": flat(40, 30, (10, 10, 10)), "fires": lifted_blacks(flat(40, 30, (10, 10, 10)))},
    {"name": "light grey (median too high)", "input": flat(40, 30, (150, 150, 150)), "fires": lifted_blacks(flat(40, 30, (150, 150, 150)))},
    {"name": "too few pixels", "input": flat(20, 20, (60, 60, 60)), "fires": lifted_blacks(flat(20, 20, (60, 60, 60)))},
]
assert [t["fires"] for t in triggers] == [True, False, False, False]

here = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(here, "..", "src", "editor", "richerDarks.vectors.json")
with open(path, "w") as f:
    json.dump({"table": T, "cases": cases, "triggers": [{**t, "width": 0} for t in triggers]}, f, separators=(",", ":"))
print("table", T[:8], "...", T[-4:], "| cases", len(cases), "| triggers ok")
