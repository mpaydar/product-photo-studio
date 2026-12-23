"""When a seller last did something here. Idle work (reading text on every photo) waits while one is active, so
it never slows what they're doing on a small computer (supervisor, 2026-12-22)."""
import re
import time

ACTIVE_SECONDS = 60.0
# What an open app asks for by itself, again and again, while nobody does anything: these don't count
_POLLS = re.compile(r"/api/(?:images|items)|/api/.*/(?:status|text|select|edge/[^/]+)|/api/batches/[^/]+")
_last = -1e9


def touch(method: str, path: str, conditional: bool) -> None:
    global _last
    if not path.startswith("/api/"):
        return
    if method in ("GET", "HEAD") and (conditional or _POLLS.fullmatch(path)):
        return
    _last = time.monotonic()


def since(moment: float) -> bool:
    """Whether a seller did something after this time.monotonic() moment."""
    return _last > moment


def seller_active() -> bool:
    return time.monotonic() - _last < ACTIVE_SECONDS


class NoteActivity:
    """Plain ASGI, so the body streams through untouched (the size limit and compression see it as before)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            touch(scope["method"], scope["path"], any(k == b"if-none-match" for k, _ in scope["headers"]))
        await self.app(scope, receive, send)
