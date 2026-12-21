from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pathlib import Path

from backend.routers import images, background, inpaint, export, compose

app = FastAPI(title="Product Photo Studio")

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
