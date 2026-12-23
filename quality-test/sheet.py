"""Scoring sheets: original | on white | on mid-grey, side by side, each panel PANEL px tall.
usage: sheet.py PHOTODIR RESULTDIR OUTDIR [PANEL]"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw
src, res, out = map(Path, sys.argv[1:4]); H = int(sys.argv[4]) if len(sys.argv) > 4 else 520
out.mkdir(parents=True, exist_ok=True)
for p in sorted(src.glob("*.jpg")):
    w = res / f"{p.stem}_white.jpg"
    if not w.exists(): continue
    ims = [Image.open(x).convert("RGB") for x in (p, w, res / f"{p.stem}_grey.jpg")]
    ims = [i.resize((round(i.width * H / i.height), H), Image.LANCZOS) for i in ims]
    sheet = Image.new("RGB", (sum(i.width for i in ims) + 20, H + 24), (40, 40, 40)); x = 0
    d = ImageDraw.Draw(sheet)
    for i, t in zip(ims, ("original", "cutout on white", "cutout on grey")):
        sheet.paste(i, (x, 24)); d.text((x + 4, 5), t, fill=(255, 255, 255)); x += i.width + 10
    sheet.save(out / f"{p.stem}.jpg", quality=88)
