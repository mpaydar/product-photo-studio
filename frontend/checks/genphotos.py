"""Generated stand-in photos for the big-batch audit: an item-like shape on a plain, slightly textured background,
numbered, at a phone photo's size. No real photos. python genphotos.py OUT N [WxH]"""
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

out, n = Path(sys.argv[1]), int(sys.argv[2])
w, h = map(int, (sys.argv[3] if len(sys.argv) > 3 else "3024x2268").split("x"))
out.mkdir(parents=True, exist_ok=True)
rng = random.Random(7)
for i in range(n):
    bg = tuple(rng.randint(150, 235) for _ in range(3))
    small = Image.new("RGB", (w // 16, h // 16), bg)
    px = small.load()
    for y in range(small.height):
        for x in range(small.width):
            d = rng.randint(-9, 9)
            px[x, y] = tuple(max(0, min(255, c + d)) for c in bg)
    img = small.resize((w, h), Image.BILINEAR).filter(ImageFilter.GaussianBlur(3))
    draw = ImageDraw.Draw(img)
    cx, cy = w // 2 + rng.randint(-w // 10, w // 10), h // 2 + rng.randint(-h // 10, h // 10)
    iw, ih = rng.randint(w // 4, w // 2), rng.randint(h // 4, h // 2)
    item = tuple(rng.randint(20, 120) for _ in range(3))
    if i % 3 == 0:
        draw.rounded_rectangle([cx - iw // 2, cy - ih // 2, cx + iw // 2, cy + ih // 2], radius=iw // 12, fill=item)
    elif i % 3 == 1:
        draw.ellipse([cx - iw // 2, cy - ih // 2, cx + iw // 2, cy + ih // 2], fill=item)
    else:
        draw.polygon([(cx, cy - ih // 2), (cx + iw // 2, cy + ih // 2), (cx - iw // 2, cy + ih // 2)], fill=item)
    draw.rectangle([cx - iw // 6, cy - ih // 10, cx + iw // 6, cy + ih // 10], fill=tuple(255 - c for c in item))
    img.save(out / f"item-{i + 1:03d}.jpg", quality=85)
print("made", n, "photos at", f"{w}x{h}", "in", out)
