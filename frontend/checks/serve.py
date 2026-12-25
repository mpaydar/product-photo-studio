"""Check server: the backend with fake models, for the browser checks in this folder. Listens on 127.0.0.1 only.

Run from the repository root: python frontend/checks/serve.py. PORT (default 8029); files go to CHECK_DATA
(default $TMPDIR/check-data), never into the repository. Two check-only switches:
- FAKE_SLOW_S: background removal takes this many seconds (FAKE_FAIL_SIZE=WxH makes photos of that size fail);
- FAKE_GUESS: the item detector says this COCO label (such as "laptop") after FAKE_GUESS_S seconds.
"""
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
os.environ.setdefault("STUDIO_UPLOAD_DIR", os.environ.get("CHECK_DATA") or str(Path(os.environ.get("TMPDIR", "/tmp")) / "check-data"))
# The real models when they are set (remote --real-models) and CHECK_REAL_MODELS=1; otherwise the fakes
REAL = os.environ.get("CHECK_REAL_MODELS") == "1" and bool(os.environ.get("STUDIO_MODEL_FILE"))
if not REAL:
    os.environ["STUDIO_FAKE_MODELS"] = "1"
sys.path.insert(0, str(ROOT))
import uvicorn  # noqa: E402
from backend.app import app  # noqa: E402
from backend.services import fake_models  # noqa: E402

_mask = fake_models.background_mask


def _slow(img):
    if os.environ.get("FAKE_FAIL_SIZE") == f"{img.size[0]}x{img.size[1]}":
        time.sleep(1)
        raise RuntimeError("simulated failure")
    time.sleep(float(os.environ.get("FAKE_SLOW_S") or 0))
    return _mask(img)


if not REAL:
    fake_models.background_mask = _slow

# This run's token (run.sh), so a check knows it's talking to its own throwaway server before it deletes anything.
# First in the routes: the built frontend's mount catches every path.
from starlette.routing import Route  # noqa: E402
from starlette.responses import JSONResponse  # noqa: E402

_TOKEN = os.environ.get("CHECK_TOKEN", "")
app.router.routes.insert(0, Route("/api/check-server", lambda _req: JSONResponse({"token": _TOKEN} if _TOKEN else {}, headers={"Cache-Control": "no-store"})))

if os.environ.get("FAKE_GUESS"):
    import numpy as np
    from backend.services import guess as _guess

    _guess.available = lambda: True

    def _detect(rgb):
        time.sleep(float(os.environ.get("FAKE_GUESS_S") or 0.6))
        h, w = rgb.shape[:2]
        return np.array([[w * .1, h * .1, w * .8, h * .8, .9, 0]], np.float32), [os.environ["FAKE_GUESS"]]

    _guess._detect = _detect

uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("PORT") or 8029), log_level="info")
