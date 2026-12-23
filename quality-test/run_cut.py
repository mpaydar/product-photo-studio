"""Cutout quality test: each photo through the live release's own code path (bg_removal.predict + finish, then
library._edges, i.e. the "Check the edges" result), with the pinned BiRefNet-lite 1024 file (STUDIO_MODEL_FILE).
usage (repo root): python quality-test/run_cut.py PHOTODIR OUTDIR START END
Writes OUTDIR/<name>.png (the app's cutout), <name>_white.jpg, <name>_grey.jpg, and prints "ROW {json}" per photo."""
import io, json, os, sys, time
from pathlib import Path
sys.path.insert(0, os.getcwd())
import numpy as np
from PIL import Image
from backend.services import bg_removal, library

src, out = Path(sys.argv[1]), Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
MODEL = os.environ.get("CUT_MODEL") or bg_removal.DEFAULT_MODEL
names = sorted(p.name for p in src.glob("*.jpg"))[int(sys.argv[3]):int(sys.argv[4])]
print("model", MODEL, bg_removal.describe_model() if MODEL == bg_removal.DEFAULT_MODEL else os.environ.get("U2NET_HOME"), flush=True)
for n in names:
    path = src / n
    t0 = time.perf_counter()
    predicted = bg_removal.predict(path, MODEL)
    t1 = time.perf_counter()
    png = bg_removal.finish(predicted)
    t2 = time.perf_counter()
    edges = library._edges(path, png)
    t3 = time.perf_counter()
    stem = n[:-4]
    (out / f"{stem}.png").write_bytes(png)
    cut = Image.open(io.BytesIO(png)).convert("RGBA")
    for tag, colour in (("white", (255, 255, 255, 255)), ("grey", (128, 128, 128, 255))):
        Image.alpha_composite(Image.new("RGBA", cut.size, colour), cut).convert("RGB").save(out / f"{stem}_{tag}.jpg", quality=92)
    a = np.asarray(cut.getchannel("A"))
    e = json.loads(edges) if edges else None
    print("ROW " + json.dumps({"model": MODEL, "photo": n, "size": list(cut.size), "predict_s": round(t1 - t0, 2), "finish_s": round(t2 - t1, 2),
                               "edges_s": round(t3 - t2, 2), "total_s": round(t3 - t0, 2),
                               "kept_share": round(float((a > 127).mean()), 4),
                               "check": e and e["check"], "share": e and e["share"], "rim_dropped_share": e and e.get("rim_dropped_share"),
                               "stretches": e and [{"box": s["box"], "luminance": s["luminance"], "bright_inside": s["bright_inside"]} for s in e["stretches"]]}),
          flush=True)
