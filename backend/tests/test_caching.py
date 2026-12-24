"""Cache-Control defaults: the built app's hashed files for a year, the page and every API answer checked each
time, API answers never kept by a shared cache."""
from fastapi import FastAPI
from fastapi.responses import PlainTextResponse
from fastapi.testclient import TestClient

from backend.caching import CacheDefaults


def app_with_defaults() -> TestClient:
    app = FastAPI()
    app.add_middleware(CacheDefaults)

    @app.get("/assets/index-3f2a1b.js")
    def asset():
        return PlainTextResponse("x")

    @app.get("/")
    def page():
        return PlainTextResponse("<html>")

    @app.get("/api/things")
    def things():
        return {"a": 1}

    @app.get("/api/own")
    def own():
        return PlainTextResponse("x", headers={"Cache-Control": "no-store"})

    @app.get("/api/missing")
    def missing():
        return PlainTextResponse("no", status_code=404)
    return TestClient(app)


def test_defaults():
    c = app_with_defaults()
    assert c.get("/assets/index-3f2a1b.js").headers["cache-control"] == "public, max-age=31536000, immutable"
    assert c.get("/").headers["cache-control"] == "no-cache"
    assert c.get("/api/things").headers["cache-control"] == "private, no-cache"
    assert c.get("/api/own").headers["cache-control"] == "no-store", "a route's own header is kept"
    assert "cache-control" not in c.get("/api/missing").headers


def test_the_real_app_keeps_api_answers_private(client, upload):
    from .conftest import png, product_photo

    assert client.get("/api/health").headers["cache-control"] == "no-store", "health says so itself: never kept"
    image = upload(png(product_photo()))
    assert client.get(f"/api/images/{image}/text").headers["cache-control"] == "private, no-cache", "the default"
    for params in ({}, {"size": "medium"}, {"size": "thumb"}):
        assert client.get(f"/api/images/{image}", params=params).headers["cache-control"].startswith("private")
