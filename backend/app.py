import asyncio
import logging
import re
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pathlib import Path

from backend.errors import install_error_handlers
from backend.caching import CacheDefaults
from backend.limits import RequestSizeLimit
from backend.routers import (edge, items, text, images, background, batches, inpaint, export, compose, rules, collages,
                             replace, taps, listings)
from backend.services import activity, batch_work, model_process, worker
from backend.services.image_store import cleanup_legacy_files
from backend.services.collages import get_collages
from backend.services.library import get_library

logging.basicConfig(format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("backend").setLevel(logging.INFO)  # other libraries only report problems
logger = logging.getLogger(__name__)

CLEANUP_INTERVAL = 600  # seconds
SHUTDOWN_WAIT_SECONDS = 30  # for an export or photo step already running


async def _purge_loop():
    """Deleted photos and collages go for good once their few seconds of undo are over."""
    while True:
        await asyncio.sleep(1)
        try:
            await worker.images.run(get_library().purge_deleted)
        except Exception:
            logger.exception("Deleting failed")


async def _cleanup_loop():
    while True:
        for cleanup in (cleanup_legacy_files, get_library().cleanup_expired, get_collages().cleanup):
            try:
                cleanup()
            except Exception:  # try again next round, or deletion would stop for good
                logger.exception("Cleanup failed")
        await asyncio.sleep(CLEANUP_INTERVAL)


@asynccontextmanager
async def lifespan(app: FastAPI):
    from backend.services.render import warn_without_text_shaping

    warn_without_text_shaping()
    get_library().recover()
    get_library().purge_deleted(everything=True)  # undo never outlives a restart
    if get_library().made_before_colours:
        batch_work.repair_colours(get_library())
    from backend.services import bg_removal, inpainter

    for line in (bg_removal.describe_model(), inpainter.describe_model()):
        (logger.info if "not set" not in line else logger.warning)(line)
    model_process.models.open()
    tasks = [
        asyncio.create_task(_cleanup_loop()),
        asyncio.create_task(_purge_loop()),
        asyncio.create_task(batch_work.run_forever(worker.models, batch_work.process_next_photo)),
        asyncio.create_task(batch_work.run_forever(worker.images, batch_work.build_next_export)),
    ]
    yield
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    model_process.models.stop()  # a running model run ends now, so its photo step does too
    for pool in (worker.models, worker.images):
        if not await pool.drain(SHUTDOWN_WAIT_SECONDS):
            logger.warning("Background work still running at shutdown; the library refuses it from now on")


app = FastAPI(title="Product Photo Studio", lifespan=lifespan)
install_error_handlers(app)


app.add_middleware(RequestSizeLimit)
app.add_middleware(CacheDefaults)
app.add_middleware(activity.NoteActivity)  # idle work waits while a seller is active
# The app's code and JSON go compressed (the JS: 501 KB raw, 157 KB gzipped: seconds on a slow phone line).
# Starlette leaves images, ZIPs and fonts alone, as they are compressed already. Level 6: nearly as small as
# 9, at a fraction of the time.
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(replace.router)
app.include_router(listings.router)
app.include_router(items.router)
app.include_router(text.router)
app.include_router(edge.router)
app.include_router(taps.router)  # before batches, whose /photos/{photo_id}/{kind} would catch /select
app.include_router(images.router)
app.include_router(background.router)
app.include_router(batches.router)
app.include_router(inpaint.router)
app.include_router(export.router)
app.include_router(compose.router)
app.include_router(rules.router)
app.include_router(collages.router)


BUILD_COMMIT = Path(__file__).parent.parent / "frontend" / "dist" / ".build-commit"  # written by the build


def build_commit() -> str:
    """The commit this app was built from (for deploy checks), or "unknown"."""
    try:
        text = BUILD_COMMIT.read_text(encoding="ascii", errors="replace").strip()[:64]
    except OSError:
        return "unknown"
    return text if re.fullmatch(r"[0-9a-f]{7,40}", text) else "unknown"


@app.get("/api/health", tags=["health"])
async def health():
    return JSONResponse({"status": "ok", "commit": build_commit()}, headers={"Cache-Control": "no-store"})


# Serve built frontend if it exists. Keep this mount last: "/" catches every path.
frontend_dist = Path(__file__).parent.parent / "frontend" / "dist"
if frontend_dist.exists():
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="frontend")
