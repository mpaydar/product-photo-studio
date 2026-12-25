"""Shot faults vs. cutout quality (AI camera scope, 2026-12-24).

Each clean public stand-in (CC0/PD/CC BY, graded untouched by both scorers in the 48-photo test) is scaled to a
camera-like frame (1280 px long side) and cut out by the live code path (bg_removal.predict + finish). That clean
cutout is the reference. Then each fault is applied at rising strength, the live path runs again, and the cutout
is compared with the reference moved the same way (IoU of alpha > 127; mean alpha error).
For every variant the cheap live-check metrics are computed on a 320 px frame, the way the camera would, so the
thresholds come out in the camera's own units.

usage (repo root): python tools/camq/faults.py PHOTODIR OUTDIR START END   (bases sorted by name)
prints "ROW {json}" per variant. Env: CAMQ_BASES, CAMQ_FAULTS (what to run), SKIP_FILE (rows already done), LIMIT (stop after
this many cutouts), REST_AFTER (s of rest after each), COOL_C/COOL_S (wait until <= COOL_C for COOL_S s), SAVE_EVERY (keep jpg+alpha).
"""

import glob
import io
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, os.getcwd())
import numpy as np
import cv2
from PIL import Image
from backend.services import bg_removal, library
from backend.services import model_process as _mp

# The model runs in the app's worker process: start it through a bootstrap that makes every ORT session use 1
# intra-op and 1 inter-op thread (moeserver heat). OMP/MKL threads come from the environment (set to 1 by the caller).
_BOOT = (
    "import onnxruntime as ort, runpy\n"
    "_SO = ort.SessionOptions\n"
    "class SO(_SO):\n"
    "    def __init__(self, *a, **k):\n"
    "        super().__init__(*a, **k); self.intra_op_num_threads = 1; self.inter_op_num_threads = 1\n"
    "ort.SessionOptions = SO\n"
    "runpy.run_module('backend.services.model_worker', run_name='__main__')\n"
)
_mp.models._command = [sys.executable, "-c", _BOOT]

BASES = "q00 q04 q06 q08 q15 q16 q23 q27 q33 q34 q38 q46".split()  # 12 of the 19, one or two per type
LONG = 1280
FAULTS = {
    "blur": [3, 6, 10],  # gaussian sigma, px at 1280
    "motion": [10, 20, 40],  # motion streak length, px at 1280
    "dark": [0.3, 0.15, 0.07],  # exposure (linear), left dark (no auto gain)
    "lowlight": [0.15, 0.07, 0.03],  # exposure with sensor noise, then auto gain back (what phones do)
    "bright": [1.6, 2.2, 3.0],  # over-exposure (linear gain, clipped)
    "glare": [0.1, 0.2, 0.35],  # specular spot radius, share of the item's box diagonal
    "lowcontrast": [0.5, 0.7, 0.85],  # item colours pulled this far toward the background's
    "small": [1.0, 0.4, 0.25, 0.15],  # item scaled by this on a plain backdrop of its bg colour (1.0 = control)
    "cutoff": [0.05, 0.15, 0.3],  # share of the item's width pushed past the nearest frame edge
    "tilt": [5, 15, 30],  # roll, degrees
}
RNG = np.random.default_rng(20261224)


# ---------- the camera's live metrics (port 1:1 to JS; 320 px long side, INTER_AREA) ----------
def _lab(rgb):
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32) * np.array([100 / 255, 1, 1], np.float32) - np.array(
        [0, 128, 128], np.float32
    )


def live_metrics(rgb):
    h, w = rgb.shape[:2]
    s = 320 / max(h, w)
    f = cv2.resize(rgb, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA)
    H, W = f.shape[:2]
    y = (0.299 * f[..., 0] + 0.587 * f[..., 1] + 0.114 * f[..., 2]).astype(np.float32)
    lap = cv2.filter2D(
        y, cv2.CV_32F, np.array([[0, 1, 0], [1, -4, 1], [0, 1, 0]], np.float32), borderType=cv2.BORDER_REPLICATE
    )
    cy0, cy1, cx0, cx1 = int(H * 0.2), int(H * 0.8), int(W * 0.2), int(W * 0.8)  # centre 60% box
    lab = _lab(f)
    r = max(2, round(min(H, W) * 0.06))  # outer ring, 6%
    ring = np.zeros((H, W), bool)
    ring[:r] = ring[-r:] = True
    ring[:, :r] = ring[:, -r:] = True
    bg = np.median(lab[ring], axis=0)
    de = np.linalg.norm(lab - bg, axis=2)
    fg = de > 15
    e = max(1, round(min(H, W) * 0.03))  # edge strips, 3%
    sides = [fg[:e].mean(), fg[-e:].mean(), fg[:, :e].mean(), fg[:, -e:].mean()]
    ys, xs = np.nonzero(fg)
    bbox = [xs.min() / W, ys.min() / H, (xs.max() + 1) / W, (ys.max() + 1) / H] if len(xs) else None
    # sharpness only where there is detail of the item: lap variance over the fg pixels in the centre box
    cfg = fg[cy0:cy1, cx0:cx1]
    lc = lap[cy0:cy1, cx0:cx1]
    k3 = (cy1 - cy0) * (cx1 - cx0)
    q0, q1, p0, p1 = int(H * 0.35), int(H * 0.65), int(W * 0.35), int(W * 0.65)  # centre 30% box
    return {
        "sharp_centre": float(lc.var()),
        "sharp_fg": float(lc[cfg].var()) if cfg.sum() > 0.02 * k3 else None,
        "sharp_tenengrad": float(np.mean(cv2.Sobel(y, cv2.CV_32F, 1, 0) ** 2 + cv2.Sobel(y, cv2.CV_32F, 0, 1) ** 2)),
        "luma_mean": float(y.mean()),
        "luma_centre": float(y[cy0:cy1, cx0:cx1].mean()),
        "dark_share": float((y < 40).mean()),
        "clip_share": float((y >= 250).mean()),
        "glare_fg": float(((y >= 250) & fg).sum() / max(1, fg.sum())),
        "glare_centre": float((y[cy0:cy1, cx0:cx1] >= 250).mean()),
        "noise": float(np.median(np.abs(lap[y > 8]))) if (y > 8).any() else 0.0,
        "contrast_centre": float(np.median(de[q0:q1, p0:p1])),
        "contrast_fg": float(np.median(de[fg])) if fg.any() else 0.0,
        "ring_busy": float(np.percentile(de[ring], 90)),
        "fg_share": float(fg.mean()),
        "fg_bbox": bbox,
        "fg_bbox_share": float((bbox[2] - bbox[0]) * (bbox[3] - bbox[1])) if bbox else 0.0,
        "edge_max": float(max(sides)),
        "edge_sides": [round(float(v), 4) for v in sides],
    }


def truth_metrics(rgb, alpha):
    m = alpha > 127
    H, W = m.shape
    lab = _lab(rgb)
    inside, outside = alpha > 200, alpha < 50
    ys, xs = np.nonzero(m)
    edge = np.concatenate([m[0], m[-1], m[:, 0], m[:, -1]])
    return {
        "t_share": float(m.mean()),
        "t_bbox_share": float((np.ptp(xs) + 1) * (np.ptp(ys) + 1) / (H * W)) if len(xs) else 0.0,
        "t_edge_px": int(edge.sum()),
        "t_contrast": float(np.linalg.norm(np.median(lab[inside], 0) - np.median(lab[outside], 0)))
        if inside.any() and outside.any()
        else None,
    }


# ---------- faults ----------
def _lin(u8):
    x = u8.astype(np.float32) / 255
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def _srgb(x):
    x = np.clip(x, 0, 1)
    return (np.where(x <= 0.0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - 0.055) * 255 + 0.5).astype(np.uint8)


def _bgfill(rgb, alpha):
    out = rgb[alpha < 30]
    return np.median(out, 0).astype(np.uint8) if len(out) else np.array([200, 200, 200], np.uint8)


def apply(fault, lv, rgb, alpha):
    """-> (faulted rgb, reference alpha in the same geometry)"""
    H, W = alpha.shape
    if fault == "blur":
        return cv2.GaussianBlur(rgb, (0, 0), lv), alpha
    if fault == "motion":
        k = np.zeros((int(lv), int(lv)), np.float32)
        k[int(lv) // 2] = 1
        M = cv2.getRotationMatrix2D(((lv - 1) / 2, (lv - 1) / 2), 30, 1)
        k = cv2.warpAffine(k, M, k.shape)
        k /= k.sum()
        return cv2.filter2D(rgb, -1, k), alpha
    if fault == "dark":
        return _srgb(_lin(rgb) * lv), alpha
    if fault == "lowlight":
        e = _lin(rgb) * lv * 1000  # photo-electrons at full well 1000
        e = RNG.poisson(np.maximum(e, 0)).astype(np.float32) + RNG.normal(0, 3, e.shape)  # shot + read noise
        x = _srgb(e / 1000)  # 8-bit capture, then auto gain back to the scene's level
        return _srgb(_lin(x) / lv), alpha
    if fault == "bright":
        return _srgb(_lin(rgb) * lv), alpha
    if fault == "glare":
        ys, xs = np.nonzero(alpha > 127)
        cx, cy = xs.mean(), ys.mean() - 0.15 * (np.ptp(ys))
        rad = lv * np.hypot(np.ptp(xs), np.ptp(ys))
        yy, xx = np.mgrid[:H, :W]
        g = np.exp(-(((xx - cx) / rad) ** 2 + ((yy - cy) / (0.6 * rad)) ** 2) * 2.5)[..., None]
        g = np.clip(g * 1.6, 0, 1) * (alpha[..., None] > 0)  # specular sits on the item's surface
        return _srgb(_lin(rgb) * (1 - g) + g * 1.0), alpha
    if fault == "lowcontrast":
        bg = _lin(_bgfill(rgb, alpha)[None, None])
        a = (alpha.astype(np.float32) / 255)[..., None] * lv
        return _srgb(_lin(rgb) * (1 - a) + bg * a), alpha
    if fault == "small":
        # size alone: the item (by the reference alpha) scaled by lv, composited at its own centre on a plain
        # backdrop of its background's median colour (light vignette + sensor-like noise). lv 1.0 is the
        # control (full size, same backdrop), to tell the composite's own effect from the size's.
        yy, xx = np.mgrid[:H, :W]
        vig = 1 - 0.12 * (((xx - W / 2) / W) ** 2 + ((yy - H / 2) / H) ** 2) * 4
        base = _bgfill(rgb, alpha)[None, None].astype(np.float32) * vig[..., None]
        base = np.clip(base + RNG.normal(0, 2, base.shape), 0, 255).astype(np.uint8)
        ys, xs = np.nonzero(alpha > 127)
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        w2, h2 = max(1, round((x1 - x0) * lv)), max(1, round((y1 - y0) * lv))
        item = cv2.resize(rgb[y0:y1, x0:x1], (w2, h2), interpolation=cv2.INTER_AREA).astype(np.float32)
        a2 = cv2.resize(alpha[y0:y1, x0:x1], (w2, h2), interpolation=cv2.INTER_AREA)
        X0 = int(min(max(round(cx - w2 / 2), 0), W - w2))
        Y0 = int(min(max(round(cy - h2 / 2), 0), H - h2))
        out = base.astype(np.float32)
        af = (a2.astype(np.float32) / 255)[..., None]
        out[Y0 : Y0 + h2, X0 : X0 + w2] = item * af + out[Y0 : Y0 + h2, X0 : X0 + w2] * (1 - af)
        ref = np.zeros_like(alpha)
        ref[Y0 : Y0 + h2, X0 : X0 + w2] = a2
        return (out + 0.5).astype(np.uint8), ref
    if fault == "cutoff":
        ys, xs = np.nonzero(alpha > 127)
        x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
        gaps = {"l": x0, "r": W - 1 - x1, "t": y0, "b": H - 1 - y1}
        side = min(gaps, key=gaps.get)
        size = (x1 - x0) if side in "lr" else (y1 - y0)
        cut = int(gaps[side] + lv * size)
        sl = {"l": np.s_[:, cut:], "r": np.s_[:, : W - cut], "t": np.s_[cut:, :], "b": np.s_[: H - cut, :]}[side]
        return np.ascontiguousarray(rgb[sl]), np.ascontiguousarray(alpha[sl])
    if fault == "tilt":
        M = cv2.getRotationMatrix2D((W / 2, H / 2), lv, 1)
        return (
            cv2.warpAffine(rgb, M, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE),
            cv2.warpAffine(alpha, M, (W, H), flags=cv2.INTER_LINEAR, borderValue=0),
        )
    raise ValueError(fault)


# ---------- running the live path ----------
def hottest():
    t = [int(open(f).read()) / 1000 for f in glob.glob("/sys/class/thermal/thermal_zone*/temp")]
    return max(t) if t else 0.0


COOL_C = float(os.environ.get("COOL_C") or 70)
COOL_S = int(os.environ.get("COOL_S") or 120)
ABORT_C = 80.0
REST_AFTER = float(os.environ.get("REST_AFTER") or 0)  # seconds of rest after each cutout
LIMIT = int(os.environ.get("LIMIT") or 0)  # stop after this many cutouts (0 = no limit)


def cool(hold=COOL_S):
    """Wait until the hottest sensor has been <= COOL_C for `hold` seconds in a row (sampled every 10 s)."""
    ok_since = None
    while True:
        if hottest() <= COOL_C:
            ok_since = ok_since or time.monotonic()
            if time.monotonic() - ok_since >= hold:
                return
        else:
            ok_since = None
        time.sleep(10)


class Peak:
    """The hottest reading during one cutout, sampled every 0.5 s."""

    def __init__(self):
        import threading

        self.peak = hottest()
        self.done = threading.Event()
        threading.Thread(target=self.loop, daemon=True).start()

    def loop(self):
        while not self.done.wait(0.5):
            self.peak = max(self.peak, hottest())


def cut(rgb, tmp):
    Image.fromarray(rgb).save(tmp, quality=92)
    t0 = time.perf_counter()
    png = bg_removal.finish(bg_removal.predict(tmp, bg_removal.DEFAULT_MODEL))
    secs = time.perf_counter() - t0
    e = library._edges(tmp, png)
    e = json.loads(e) if e else None
    a = np.asarray(Image.open(io.BytesIO(png)).getchannel("A"))
    return a, round(secs, 2), (e and e["check"]), (e and e["share"])


def compare(a, ref):
    p, r = a > 127, ref > 127
    inter, union = (p & r).sum(), (p | r).sum()
    return {
        "iou": round(float(inter / union), 4) if union else 1.0,
        "mae": round(float(np.abs(a.astype(np.float32) - ref).mean() / 255), 4),
        "lost": round(float((r & ~p).sum() / max(1, r.sum())), 4),  # item share dropped
        "extra": round(float((p & ~r).sum() / max(1, r.sum())), 4),
    }  # background kept, per item area


def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    names = (os.environ.get("CAMQ_BASES") or " ".join(BASES)).split()[int(sys.argv[3]) : int(sys.argv[4])]
    keep = set((os.environ.get("CAMQ_FAULTS") or " ".join(FAULTS)).split()) | {"clean"}
    ran = 0
    save = os.environ.get("SAVE_EVERY")
    tmp = out / "_in.jpg"
    done = set()
    if os.environ.get("SKIP_FILE") and Path(os.environ["SKIP_FILE"]).exists():
        done = {tuple(line.split()) for line in open(os.environ["SKIP_FILE"]) if line.strip()}
    first = True
    for name in names:
        im = Image.open(src / f"{name}.jpg").convert("RGB")
        s = LONG / max(im.size)
        im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS) if s < 1 else im
        rgb = np.asarray(im).copy()
        jobs = [("clean", 0)] + [(f, lv) for f, lvs in FAULTS.items() for lv in lvs]
        cool()  # between photos (and at the start): 2 min at <= 70 C
        refp = out / f"{name}_ref.png"
        ref = cv2.imread(str(refp), cv2.IMREAD_GRAYSCALE) if refp.exists() else None
        for fault, lv in jobs:
            if fault not in keep or (name, fault, str(lv)) in done or (fault == "clean" and ref is not None):
                continue
            cool(0)  # before each cutout: <= 70 C now
            if ref is None:
                frgb, fref = rgb, None
            else:
                frgb, fref = apply(fault, lv, rgb, ref)
            pk = Peak()
            if first:  # thread check at the first cutout: the worker's thread count while it runs
                import subprocess
                import threading

                def _threads():
                    time.sleep(3)
                    proc = getattr(_mp.models, "_process", None)
                    if proc:
                        print(
                            "THREADS",
                            subprocess.run(
                                ["ps", "-L", "-o", "pid,lwp,pcpu,psr,comm", "-p", str(proc.pid)],
                                capture_output=True,
                                text=True,
                            ).stdout,
                            flush=True,
                        )

                threading.Thread(target=_threads, daemon=True).start()
                first = False
            try:
                a, secs, check, share = cut(frgb, tmp)
            finally:
                pk.done.set()
            if ref is None:
                ref = a
                fref = a
                (out / f"{name}_ref.png").write_bytes(cv2.imencode(".png", a)[1].tobytes())
            row = {
                "photo": name,
                "fault": fault,
                "level": lv,
                "secs": secs,
                "check": check,
                "share": share,
                **compare(a, fref),
                **live_metrics(frgb),
                **truth_metrics(frgb, fref),
                "peak_c": pk.peak,
            }
            if save:
                Image.fromarray(frgb).save(out / f"{name}_{fault}_{lv}.jpg", quality=85)
                cv2.imwrite(str(out / f"{name}_{fault}_{lv}_a.png"), a)
            print("ROW " + json.dumps(row), flush=True)
            ran += 1
            if pk.peak > ABORT_C:
                print(f"ABORT peak {pk.peak} C > {ABORT_C} at {name} {fault} {lv}: stopping, rows kept", flush=True)
                tmp.unlink(missing_ok=True)
                _mp.models.stop()
                sys.exit(3)
            if LIMIT and ran >= LIMIT:
                print(f"LIMIT {LIMIT} reached", flush=True)
                break
            if REST_AFTER:
                time.sleep(REST_AFTER)
        if LIMIT and ran >= LIMIT:
            break
    tmp.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
