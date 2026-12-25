"""The trial's throwaway server: our page and backend with fake models and empty data, on this Mac only (127.0.0.1).

    python native/iphone-trial/checks.py serve DATA_FOLDER      PORT (default 8041); never 8023, the live app
    python native/iphone-trial/checks.py js 'return document.title'      runs it in the app's page, prints the answer

    python native/iphone-trial/checks.py screen SHOT.png BOX.json      is the test picture in the page's box, right way up

"js" is how the checks tap and look: the page asks this server for the next piece of JavaScript. That is only for a
server nobody else can reach, so this one refuses any other address than 127.0.0.1.
"""
import asyncio
import json
import os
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


def serve(data):
    if PORT == 8023:
        sys.exit("Port 8023 is the live app")
    os.environ.update(STUDIO_UPLOAD_DIR=str(Path(data).resolve()), STUDIO_FAKE_MODELS="1")
    sys.path.insert(0, str(ROOT))
    import uvicorn
    from starlette.responses import HTMLResponse, JSONResponse
    from starlette.routing import Route

    from backend.app import app

    jobs, answers = asyncio.Queue(), asyncio.Queue()

    async def page(_):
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
elif sys.argv[1] == "screen":
    screen(*sys.argv[2:4])
else:
    with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{PORT}/trial/run", sys.argv[2].encode()), timeout=50) as r:
        out = json.load(r)
    print(json.dumps(out, indent=1))
    sys.exit("error" in out)
