import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pathlib import Path

from backend.errors import install_error_handlers
from backend.limits import RequestSizeLimit
from backend.routers import images, background, inpaint, export, compose
from backend.services.image_store import store

logger = logging.getLogger(__name__)

CLEANUP_INTERVAL = 600  # seconds


async def _cleanup_loop():
    while True:
        try:
            store.cleanup_expired()
        except Exception:  # try again next round, or deletion would stop for good
            logger.exception("Cleanup failed")
        await asyncio.sleep(CLEANUP_INTERVAL)


@asynccontextmanager
async def lifespan(app: FastAPI):
    cleanup = asyncio.create_task(_cleanup_loop())
    yield
    cleanup.cancel()


app = FastAPI(title="Product Photo Studio", lifespan=lifespan)
install_error_handlers(app)

app.add_middleware(RequestSizeLimit)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(images.router)
app.include_router(background.router)
app.include_router(inpaint.router)
app.include_router(export.router)
app.include_router(compose.router)


@app.get("/api/health", tags=["health"])
async def health():
    return {"status": "ok"}


# Serve built frontend if it exists. Keep this mount last: "/" catches every path.
frontend_dist = Path(__file__).parent.parent / "frontend" / "dist"
if frontend_dist.exists():
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="frontend")
