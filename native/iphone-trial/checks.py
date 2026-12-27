"""The trial's throwaway server: our backend with empty data, for the page packed into the trial app.

    python native/iphone-trial/checks.py serve DATA_FOLDER      on 127.0.0.1, with "js"
    python native/iphone-trial/checks.py wifi DATA_FOLDER [ADDRESS]      for the phone, see below
    python native/iphone-trial/checks.py js 'return document.title'      runs it in the app's page, prints the answer
    python native/iphone-trial/checks.py screen SHOT.png BOX.json      is the test picture in the page's box, right way up

STUDIO_APP_KEY is the key the app was built with, for all but "screen". PORT is 8041 unless set; never 8023, the live
app. STUDIO_MODEL_FILE gives real cutouts; without it they are drawn stand-ins.

Every request needs the key, which only the app sends (in its User-Agent), and one that names an origin must name the
app's. "js" is how the checks tap and look: the page asks this server for the next piece of JavaScript. "serve" is
always on 127.0.0.1.

"wifi" has no "js". It binds this Mac's private address on the Wi-Fi, so other devices there can reach the port, and is
guarded: it answers one phone only, the first that sends the key. Until then others get an empty 403, afterwards their
connections are dropped. STUDIO_ONLY=address,address drops all others from the start. It ends after an hour at most.
Only while the user is testing, after their yes.
"""
import asyncio
import hashlib
import hmac
import io
import json
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PORT = int(os.environ.get("PORT") or 8041)
KEY = os.environ.get("STUDIO_APP_KEY", "")
APP = "capacitor://localhost"  # the packed page's origin


def prepare(data):
    if PORT in (8023, 8024, 8090):
        sys.exit(f"Port {PORT} is not for the trial: 8023 is the live app")
    if not re.fullmatch("[0-9a-f]{32}", KEY):
        sys.exit("Set STUDIO_APP_KEY to the key the app was built with")
    os.environ.update(STUDIO_UPLOAD_DIR=str(Path(data).resolve()), STUDIO_ITEMS="1")
    if not os.environ.get("STUDIO_MODEL_FILE"):
        os.environ["STUDIO_FAKE_MODELS"] = "1"
    sys.path.insert(0, str(ROOT))


def for_the_app(app, only=()):
    """The page is not from this server: its origin, and no other, may read the answers, errors included."""
    from starlette.middleware.cors import CORSMiddleware

    return OnePhone(CORSMiddleware(app, allow_origins=[APP], allow_methods=["*"], allow_headers=["*"],
                                   expose_headers=["Retry-After", "Content-Disposition"]), KEY, only)


NUMBERS = ("distance_cm", "manual_cm", "measured_cm", "zoom", "focus_position", "closest_focus_cm", "width", "height", "sharp_norm", "sharp_dir", "sharp_light", "iso", "exposure_ms",
           "white_red", "white_green", "white_blue", "edge_contact", "meter_x", "meter_y", "frame_scale", "depth_width", "depth_height", "depth_measured", "depth_age_ms", "photo_ms", "camera_turn", "screen_turn")


def record(sent):
    """How a photo was taken, for the distance test: these values and no others, whatever the page sends."""
    kept = {k: sent.get(k) for k in NUMBERS}
    if any(v is not None and (type(v) not in (int, float) or not 0 <= v < 100_000) for v in kept.values()):
        raise ValueError
    ev = {k: sent.get(k) for k in ("exposure_bias", "exposure_offset", "frame_dx", "frame_dy", "frame_match")}
    if any(v is not None and (type(v) not in (int, float) or not -20 <= v <= 20) for v in ev.values()):
        raise ValueError
    tilt = {k: sent.get(k) for k in ("level_deg", "angle_deg")}
    if any(v is not None and (type(v) not in (int, float) or not -180 <= v <= 180) for v in tilt.values()):
        raise ValueError
    named = {"source": ("manual", "measured", "none"), "lens": ("wide", "ultraWide", "telephoto", None), "zoom_native": (True, False, None), "soft": (True, False, None), "light_on": (True, False, None), "turn_fits": (True, False, None), "released": ("right", "anyway", None),
             "depth": ("photo", "stream", None), "no_depth": ("skipped", "lens", "off", "none", "old", "shape", None)}
    if any(sent.get(k) not in allowed for k, allowed in named.items()):
        raise ValueError
    if not re.fullmatch(r"[\w-]{1,64}", sent["id"], re.A) or not re.fullmatch(r"[\d:.TZ-]{20,24}", sent["taken_at"], re.A):
        raise ValueError
    return {"id": sent["id"], "taken_at": sent["taken_at"], "source": sent["source"], "lens": sent.get("lens"), **kept, "zoom_native": sent.get("zoom_native"), "soft": sent.get("soft"), **ev, **tilt, "light_on": sent.get("light_on"), "depth": sent.get("depth"), "no_depth": sent.get("no_depth"), "turn_fits": sent.get("turn_fits"), "released": sent.get("released"),
            "lidar_on": sent.get("lidar_on") is True, "focusing": sent.get("focusing") is True}


def profile_name(data):
    """The colour profile a photo arrives with ("Display P3"), or "none". The backend converts to sRGB and drops it."""
    from PIL import Image, ImageCms

    try:
        with Image.open(io.BytesIO(data)) as im:
            icc = im.info.get("icc_profile")
        name = ImageCms.getProfileDescription(ImageCms.ImageCmsProfile(io.BytesIO(icc))) if icc else "none"
    except Exception:  # only a note for the test: never stops an upload
        return "unreadable"
    return re.sub(r"[^\w .-]", "", name, flags=re.A).strip()[:40] or "unreadable"


def note_profiles():
    """Every upload's profile, under the hash of the photo as it is stored: that finds its id later."""
    from backend.routers import batches, images, replace
    from backend.services.batch_work import prepare_upload

    seen = {}

    def noted(data):
        prepared = prepare_upload(data)
        seen[hashlib.sha256(prepared.data).hexdigest()] = profile_name(data)
        return prepared

    for router in (batches, images, replace):
        router.prepare_upload = noted
    return seen


def with_shots(app, data):
    """One small file per photo in the data folder, trial-shots/ID.json: beside the photos, never in them."""
    from starlette.concurrency import run_in_threadpool
    from starlette.responses import JSONResponse
    from starlette.routing import Route

    folder, profiles = Path(data).resolve() / "trial-shots", note_profiles()

    def profile(shot):
        """Of the photo there now; after a restart, what its record already said."""
        for photo in Path(data).resolve().glob(f"library/*/{shot['id']}.*"):
            name = profiles.get(hashlib.sha256(photo.read_bytes()).hexdigest())
            if name:
                return name
        before = folder / f"{shot['id']}.json"
        old = json.loads(before.read_text()) if before.is_file() else {}
        return old.get("profile") if old.get("taken_at") == shot["taken_at"] else None

    async def keep(request):
        try:
            shot = record(json.loads((await request.body())[:4000]))
        except (ValueError, KeyError, TypeError, AttributeError):
            return JSONResponse({"error": "not a record"}, 400)
        shot["profile"] = await run_in_threadpool(profile, shot)
        folder.mkdir(exist_ok=True)
        (folder / f"{shot['id']}.json").write_text(json.dumps(shot))
        return JSONResponse({})

    async def known(_):
        return JSONResponse({"shots": {f.stem: json.loads(f.read_text()) for f in folder.glob("*.json")}})

    app.router.routes[:0] = [Route("/trial/shots", keep, methods=["POST"]), Route("/trial/shots", known)]
    return app


class OnePhone:
    """Lets through only requests with the app's key, and only from the first address that sent it."""

    def __init__(self, app, key, only=()):
        self.app, self.key, self.only, self.phone = app, f"StudioTrial/{key}".encode(), only, None

    def welcome(self, address):
        return (not self.only or address in self.only) and self.phone in (None, address)

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            return await self.app(scope, receive, send)
        headers = dict(scope["headers"])
        agent = headers.get(b"user-agent", b"").split(b" ")[-1]
        address = (scope.get("client") or ("",))[0]
        ours = headers.get(b"origin", APP.encode()) == APP.encode()  # plain pictures name none
        if hmac.compare_digest(agent, self.key) and ours and address and self.welcome(address):
            if self.phone is None:
                self.phone = address
                print("The phone is here; no other device is answered from now on.", flush=True)
            return await self.app(scope, receive, send)
        if scope["type"] == "http":
            await send({"type": "http.response.start", "status": 403, "headers": [(b"content-length", b"0")]})
            await send({"type": "http.response.body", "body": b""})
        else:
            await send({"type": "websocket.close", "code": 1008})


def wifi(data, address=None):
    data = Path(data)
    ours = data / "iphone-trial"  # says the folder is a trial's own, so a restart may go on with its photos
    if data.exists() and any(data.iterdir()) and not ours.is_file():
        sys.exit("The data folder must be empty, or an earlier trial's")
    address = address or subprocess.run(["ipconfig", "getifaddr", "en0"], capture_output=True, text=True).stdout.strip()
    if not re.fullmatch(r"(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d+)+", address):
        sys.exit(f"Not a private address of this Mac: {address or 'no Wi-Fi'}")
    prepare(data)
    data.mkdir(parents=True, exist_ok=True)
    ours.touch()
    import uvicorn
    from uvicorn.protocols.http.auto import AutoHTTPProtocol

    from backend.app import app

    if os.environ.get("STUDIO_MODEL_FILE"):
        from backend.services import bg_removal, model_process

        # Loaded before the port opens, with a public picture that never enters the library, and kept for the hour
        model_process.IDLE_SECONDS = 3600.0
        bg_removal.predict(ROOT / "frontend/src/studio/start/headphones-source.jpg")
        print("Real cutouts: the model is loaded.", flush=True)

    guard = for_the_app(with_shots(app, data), [a.strip() for a in os.environ.get("STUDIO_ONLY", "").split(",") if a.strip()])

    class Door(AutoHTTPProtocol):
        """Drops a connection from any other address before a byte is read or sent."""

        dropped = False

        def connection_made(self, transport):
            if guard.welcome(transport.get_extra_info("peername")[0]):
                return super().connection_made(transport)
            self.dropped = True
            transport.abort()

        def connection_lost(self, exc):
            if not self.dropped:
                super().connection_lost(exc)

    server = uvicorn.Server(uvicorn.Config(guard, http=Door, host=address, port=PORT, log_level="info", server_header=False,
                                           timeout_graceful_shutdown=5))

    async def an_hour():
        task = asyncio.create_task(server.serve())
        await asyncio.wait([task], timeout=int(os.environ.get("STOP_AFTER_S") or 3600))
        server.should_exit = True
        await task

    asyncio.run(an_hour())
    print("Test server closed.")


def serve(data):
    prepare(data)
    import uvicorn
    from starlette.responses import JSONResponse
    from starlette.routing import Route

    from backend.app import app
    from backend.services import bg_removal

    predict, switch = bg_removal.predict, Path(data) / "cut-off"

    def cut_off(*a, **k):
        """`touch DATA_FOLDER/cut-off`: the next item runs out of the picture, for the warning. Its mask is moved; what
        the server measures on it is real."""
        img, rgb, mask = predict(*a, **k)
        if switch.exists() and mask.getbbox():
            switch.unlink()
            left, _, right, _ = mask.getbbox()
            moved = mask.copy()
            moved.paste(0, (0, 0, *mask.size))
            moved.paste(mask, (mask.width - (left + right) // 2, 0))
            mask = moved
        return img, rgb, mask

    bg_removal.predict = cut_off
    jobs, answers = asyncio.Queue(), asyncio.Queue()

    async def started(_):
        nonlocal jobs
        old, jobs = jobs, asyncio.Queue()  # a page that's gone may still be waiting on the old one
        while not old.empty():
            jobs.put_nowait(old.get_nowait())
        return JSONResponse({})

    async def following(_):
        try:
            return JSONResponse({"js": await asyncio.wait_for(jobs.get(), 10)})
        except asyncio.TimeoutError:
            return JSONResponse({})

    async def answer(request):
        await answers.put(await request.json())
        return JSONResponse({})

    async def run(request):
        while not answers.empty():
            answers.get_nowait()
        await jobs.put((await request.body()).decode())
        try:
            return JSONResponse(await asyncio.wait_for(answers.get(), 40))
        except asyncio.TimeoutError:
            return JSONResponse({"error": "the page didn't answer"})

    app.router.routes[:0] = [Route("/trial/started", started), Route("/trial/next", following),
                             Route("/trial/answer", answer, methods=["POST"]), Route("/trial/run", run, methods=["POST"])]
    uvicorn.run(for_the_app(with_shots(app, data)), host="127.0.0.1", port=PORT, log_level="info")


def screen(shot, box):
    """The test picture has a red top edge and a blue left edge, dimmed when they're outside the camera's box."""
    from PIL import Image

    im = Image.open(shot).convert("RGB")
    x, y, w, h, page = json.loads(Path(box).read_text())["ok"]
    k, edge = im.width / page, min(w, h) / 40
    top, left, middle = (im.getpixel((int(a * k), int(b * k))) for a, b in ((x + w * .8, y + edge), (x + edge, y + h * .8), (x + w * .87, y + h * .75)))
    # Beside the picture the page is solid: above it, or left of it where it reaches the top of the screen
    beside = im.getpixel((im.width // 2, 3) if y * k > 10 else (3, im.height // 2))
    ok = top[0] > max(120, 2 * max(top[1:])) and left[2] > max(120, 1.5 * max(left[:2])) and min(middle) > 150 and max(beside) < 40
    print("  ok   " if ok else "  WRONG", f"on the screen: top edge {top}, left edge {left}, picture {middle}")
    sys.exit(not ok)


if sys.argv[1] == "serve":
    serve(sys.argv[2])
elif sys.argv[1] == "wifi":
    wifi(*sys.argv[2:4])
elif sys.argv[1] == "screen":
    screen(*sys.argv[2:4])
else:
    with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{PORT}/trial/run", sys.argv[2].encode(),
                                                       {"User-Agent": f"StudioTrial/{KEY}"}), timeout=50) as r:
        out = json.load(r)
    print(json.dumps(out, indent=1))
    sys.exit("error" in out)
