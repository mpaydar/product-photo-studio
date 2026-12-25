"""The trial's throwaway server: our page and backend with fake models and empty data, on this Mac only (127.0.0.1).

    python native/iphone-trial/checks.py serve DATA_FOLDER      PORT (default 8041); never 8023, the live app
    STUDIO_APP_KEY=... python native/iphone-trial/checks.py wifi DATA_FOLDER [ADDRESS]      the phone step, see below
    python native/iphone-trial/checks.py js 'return document.title'      runs it in the app's page, prints the answer

    python native/iphone-trial/checks.py screen SHOT.png BOX.json      is the test picture in the page's box, right way up

"js" is how the checks tap and look: the page asks this server for the next piece of JavaScript. That is only for a
server nobody else can reach, so "serve" is always on 127.0.0.1.

"wifi" has no "js". It listens on this Mac's Wi-Fi address only, for an hour at most, and answers one phone: the first
that sends the key built into the app. Until then others get an empty 403, afterwards their connections are dropped.
STUDIO_ONLY=address,address drops all others from the start. Only while the user is testing, after their yes.
"""
import asyncio
import hmac
import json
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PORT = int(os.environ.get("PORT") or 8041)
DRIVER = """<script>(async () => {
  const F = Object.getPrototypeOf(async function(){}).constructor;
  for (;;) try {
    const job = await (await fetch('/trial/next')).json();
    if (!job.js) continue;
    let out; try { out = {ok: await new F(job.js)()} } catch (e) { out = {error: String(e && e.stack || e)} }
    await fetch('/trial/answer', {method: 'POST', body: JSON.stringify(out)});
  } catch (e) { await new Promise((r) => setTimeout(r, 1000)) }
})()</script>"""


def prepare(data):
    if PORT == 8023:
        sys.exit("Port 8023 is the live app")
    os.environ.update(STUDIO_UPLOAD_DIR=str(Path(data).resolve()), STUDIO_FAKE_MODELS="1")
    sys.path.insert(0, str(ROOT))


class OnePhone:
    """Lets through only requests with the app's key, and only from the first address that sent it."""

    def __init__(self, app, key, only=()):
        self.app, self.key, self.only, self.phone = app, f"StudioTrial/{key}".encode(), only, None

    def welcome(self, address):
        return (not self.only or address in self.only) and self.phone in (None, address)

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            return await self.app(scope, receive, send)
        agent = dict(scope["headers"]).get(b"user-agent", b"").split(b" ")[-1]
        address = (scope.get("client") or ("",))[0]
        if hmac.compare_digest(agent, self.key) and address and self.welcome(address):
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
    key = os.environ.get("STUDIO_APP_KEY", "")
    if not re.fullmatch("[0-9a-f]{32}", key):
        sys.exit("Set STUDIO_APP_KEY to the key the app was built with")
    if Path(data).exists() and any(Path(data).iterdir()):
        sys.exit("The data folder must be empty")
    address = address or subprocess.run(["ipconfig", "getifaddr", "en0"], capture_output=True, text=True).stdout.strip()
    if not re.fullmatch(r"(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d+)+", address):
        sys.exit(f"Not a private address of this Mac: {address or 'no Wi-Fi'}")
    prepare(data)
    import uvicorn
    from uvicorn.protocols.http.auto import AutoHTTPProtocol

    from backend.app import app

    guard = OnePhone(app, key, [a.strip() for a in os.environ.get("STUDIO_ONLY", "").split(",") if a.strip()])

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
    from starlette.responses import HTMLResponse, JSONResponse
    from starlette.routing import Route

    from backend.app import app

    jobs, answers = asyncio.Queue(), asyncio.Queue()

    async def page(_):
        nonlocal jobs
        old, jobs = jobs, asyncio.Queue()  # a page that's gone may still be waiting on the old one
        while not old.empty():
            jobs.put_nowait(old.get_nowait())
        html = (ROOT / "frontend/dist/index.html").read_text()
        return HTMLResponse(html.replace("</body>", DRIVER + "</body>"), headers={"Cache-Control": "no-store"})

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

    app.router.routes[:0] = [Route("/", page), Route("/trial/next", following),
                             Route("/trial/answer", answer, methods=["POST"]), Route("/trial/run", run, methods=["POST"])]
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="info")


def screen(shot, box):
    """The test picture has a red top edge and a blue left edge."""
    from PIL import Image

    im = Image.open(shot).convert("RGB")
    x, y, w, h, page = json.loads(Path(box).read_text())["ok"]
    k, edge = im.width / page, min(w, h) / 40
    top, left, middle = (im.getpixel((int(a * k), int(b * k))) for a, b in ((x + w * .8, y + edge), (x + edge, y + h * .8), (x + w * .87, y + h * .75)))
    ok = top[0] > 200 > 120 > top[2] and left[2] > 200 > 80 > left[0] and min(middle) > 150 and max(im.getpixel((im.width // 2, 3))) < 40
    print("  ok   " if ok else "  WRONG", f"on the screen: top edge {top}, left edge {left}, picture {middle}")
    sys.exit(not ok)


if sys.argv[1] == "serve":
    serve(sys.argv[2])
elif sys.argv[1] == "wifi":
    wifi(*sys.argv[2:4])
elif sys.argv[1] == "screen":
    screen(*sys.argv[2:4])
else:
    with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{PORT}/trial/run", sys.argv[2].encode()), timeout=50) as r:
        out = json.load(r)
    print(json.dumps(out, indent=1))
    sys.exit("error" in out)
