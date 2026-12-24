"""python3 coverdiff.py <zip with serial> <zip without> <name suffix>: where the two saves of one photo differ.

Prints JSON: the changed region's box (fractions of the picture), how much of the picture it is, the largest
difference outside it (JPEG noise only, if the cover is all that changed), and the detail inside it in each
save (a mosaic has much less). Used by saveall.mjs; needs Pillow and numpy (the backend's own)."""
import io, json, sys, zipfile

import numpy as np
from PIL import Image


def picture(zip_path, suffix):
    # A single saved file (the editor's Save) is read as it is
    if not zip_path.endswith(".zip"):
        return np.asarray(Image.open(zip_path).convert("L"), dtype=np.float32)
    z = zipfile.ZipFile(zip_path)
    name = next(n for n in z.namelist() if n.endswith(suffix))
    return np.asarray(Image.open(io.BytesIO(z.read(name))).convert("L"), dtype=np.float32)


a, b = picture(sys.argv[1], sys.argv[3]), picture(sys.argv[2], sys.argv[3])
if a.shape != b.shape:
    print(json.dumps({"error": f"sizes differ {a.shape} {b.shape}"}))
    sys.exit()
h, w = a.shape
diff = np.abs(a - b)
mask = diff > 24  # well above JPEG noise
if not mask.any():
    print(json.dumps({"changed": 0}))
    sys.exit()
ys, xs = np.nonzero(mask)
y0, y1, x0, x1 = int(np.percentile(ys, 1)), int(np.percentile(ys, 99)) + 1, int(np.percentile(xs, 1)), int(np.percentile(xs, 99)) + 1
pad = max(8, (y1 - y0) // 2)
outside = np.ones_like(mask)
outside[max(0, y0 - pad):y1 + pad, max(0, x0 - pad):x1 + pad] = False


def detail(img):
    # Mean absolute difference between neighbouring pixels: a mosaic's blocks are flat inside
    region = img[y0:y1, x0:x1]
    return float(np.mean(np.abs(np.diff(region, axis=1)))) if region.shape[1] > 1 else 0.0


print(json.dumps({
    "changed": float(mask.mean()),
    "box": [x0 / w, y0 / h, x1 / w, y1 / h],
    "outside_p999": float(np.percentile(diff[outside], 99.9)),
    "detail_with": detail(a),
    "detail_without": detail(b),
}))
