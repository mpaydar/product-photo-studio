import io
import os
import threading
import time

import pytest
from PIL import Image

from .conftest import png, product_photo


def jpeg(img, **kwargs):
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=95, **kwargs)
    return buf.getvalue()


def send(client, data, name="photo.jpg"):
    return client.post("/api/upload", files={"files": (name, data)})


def assert_error(res, status, code):
    assert res.status_code == status, res.text
    assert res.json()["error"]["code"] == code
    assert res.json()["detail"], "existing clients read detail"


# --- uploads


def test_html_named_as_an_image_or_page_is_rejected(client, library):
    for name in ("page.html", "photo.png"):
        assert_error(send(client, b"<html><script>alert(1)</script></html>", name), 415, "unsupported_type")
    assert [p for p in library.root.iterdir() if p.is_dir()] == []


def test_type_comes_from_content_not_name(client):
    for name in ("photo.html", "IMG_0001.HEIC"):
        image_id = send(client, jpeg(product_photo()), name).json()["images"][0]["image_id"]
        res = client.get(f"/api/images/{image_id}")
        assert res.headers["content-type"] == "image/jpeg"
        assert res.headers["x-content-type-options"] == "nosniff"


def test_multi_picture_phone_jpeg_is_accepted(client):
    buf = io.BytesIO()
    product_photo().save(buf, format="MPO", save_all=True, append_images=[product_photo()])
    assert Image.open(io.BytesIO(buf.getvalue())).format == "MPO"
    assert send(client, buf.getvalue()).status_code == 200


def test_gif_is_rejected(client):
    buf = io.BytesIO()
    product_photo().save(buf, format="GIF")
    assert_error(send(client, buf.getvalue()), 415, "unsupported_type")


@pytest.mark.parametrize("encode", [jpeg, png])
def test_truncated_image_is_rejected(client, encode):
    noise = Image.effect_noise((300, 300), 80).convert("RGB")
    data = encode(noise)
    assert_error(send(client, data[: len(data) // 2]), 400, "invalid_image")


def test_oversized_file_and_image_are_rejected(client, monkeypatch):
    from backend.routers import images

    huge = png(Image.new("1", (10_000, 6_000)))
    assert_error(send(client, huge), 413, "image_too_large")
    monkeypatch.setattr(images, "MAX_FILE_BYTES", 1000)
    assert_error(send(client, b"x" * 1001), 413, "file_too_large")


def test_request_body_is_limited_while_reading(client, monkeypatch):
    from backend import limits

    monkeypatch.setattr(limits, "MAX_REQUEST_BYTES", 1000)
    assert_error(send(client, b"x" * 5000), 413, "request_too_large")


def test_one_bad_file_does_not_lose_the_others(client):
    files = [("files", ("good.png", png(product_photo()))), ("files", ("bad.png", b"nope"))]
    res = client.post("/api/upload", files=files)
    assert res.status_code == 200
    assert [i["filename"] for i in res.json()["images"]] == ["good.png"]
    assert [(e["filename"], e["code"]) for e in res.json()["errors"]] == [("bad.png", "unsupported_type")]


# --- limits on generated images


@pytest.mark.parametrize("path, extra", [
    ("compose", {"layers": [], "canvas_width": 100}),
    ("compose", {"canvas_width": 100_000}),
    ("compose", {"layer": {"width": 100_000}}),
    ("compose", {"bgcolor": [1, 2]}),
    ("enhance", {"output_size": 100_000}),
    ("enhance", {"padding_pct": 0.5}),
    ("enhance", {"bgcolor": [300, 0, 0]}),
    ("crop", {"x": 0, "y": 0, "width": 0, "height": 5}),
    ("crop", {"x": 0, "y": 0, "width": 5, "height": 5, "output_width": 100_000, "output_height": 5}),
    ("export", {"format": "exe"}),
    ("export", {"quality": 1000}),
    ("inpaint", {"mask": "", "mode": "other"}),
])
def test_out_of_range_requests_are_rejected(client, upload, path, extra):
    image_id = upload(png(product_photo()))
    body = {"image_id": image_id, **extra}
    if path == "compose":
        body = {"layers": [{"image_id": image_id, **extra.pop("layer", {})}], **extra}
    assert_error(client.post(f"/api/{path}", json=body), 422, "invalid_request")


def test_crop_stays_inside_the_image(client, upload, fetch):
    image_id = upload(png(product_photo()))
    box = {"x": 150, "y": 150, "width": 50_000, "height": 50_000}
    assert client.post("/api/crop", json={"image_id": image_id, **box}).status_code == 200
    assert fetch(image_id, "cropped").size == (50, 50)
    outside = {"x": 500, "y": 0, "width": 10, "height": 10}
    assert_error(client.post("/api/crop", json={"image_id": image_id, **outside}), 422, "invalid_crop")


@pytest.mark.parametrize("mask", ["not base64!", "aGVsbG8="])
def test_bad_mask_is_a_clear_error(client, upload, mask):
    image_id = upload(png(product_photo()))
    assert_error(client.post("/api/inpaint", json={"image_id": image_id, "mask": mask}), 422, "invalid_mask")


def test_missing_ai_repair_is_a_clear_error(client, upload, monkeypatch):
    import base64
    import sys

    monkeypatch.setitem(sys.modules, "iopaint", None)
    monkeypatch.setitem(sys.modules, "iopaint.schema", None)
    mask = base64.b64encode(png(Image.new("L", (200, 200), 255))).decode()
    body = {"image_id": upload(png(product_photo())), "mask": mask, "mode": "ai"}
    assert_error(client.post("/api/inpaint", json=body), 501, "not_installed")


# --- cleanup


def test_unused_images_expire_but_used_ones_stay(client, upload, library):
    from backend.services.library import SINGLE_RETENTION

    upload(png(product_photo()))
    used = upload(png(product_photo()))
    library._db.execute("UPDATE batches SET last_activity = last_activity - ?", (SINGLE_RETENTION + 1,))
    assert client.get(f"/api/images/{used}").status_code == 200
    library.cleanup_expired()
    assert [i["image_id"] for i in client.get("/api/images").json()["images"]] == [used]
    assert len([p for p in library.root.iterdir() if p.is_dir()]) == 1


def test_startup_removes_only_old_files_this_app_created(client, tmp_path):
    from backend.services.image_store import LEGACY_RETENTION

    names = {"0123456789ab.png": True, "0123456789ab_nobg.png": True, "ba9876543210.jpg": False, "holiday.jpg": True}
    for name, is_old in names.items():
        (tmp_path / name).write_bytes(b"x")
        if is_old:
            past = time.time() - LEGACY_RETENTION - 60
            os.utime(tmp_path / name, (past, past))
    with client:  # runs startup
        client.get("/api/health")
    assert {p.name for p in tmp_path.iterdir()} == {"ba9876543210.jpg", "holiday.jpg"}


def test_cleanup_keeps_running_after_a_failure(client, monkeypatch, library):
    from backend import app as app_module

    calls, ran_again = [], threading.Event()

    def flaky():
        calls.append(1)
        if len(calls) == 1:
            raise PermissionError("disk problem")
        ran_again.set()

    monkeypatch.setattr(app_module, "CLEANUP_INTERVAL", 0.01)
    monkeypatch.setattr(library, "cleanup_expired", flaky)
    with client:
        assert ran_again.wait(5)


@pytest.mark.parametrize("error", [FileNotFoundError, PermissionError])
def test_one_stuck_file_does_not_block_the_others(client, tmp_path, monkeypatch, error):
    from pathlib import Path

    from backend.services.image_store import LEGACY_RETENTION, cleanup_legacy_files

    past = time.time() - LEGACY_RETENTION - 60
    for name in ("aaaaaaaaaaaa.png", "bbbbbbbbbbbb.png", "cccccccccccc.png"):
        (tmp_path / name).write_bytes(b"x")
        os.utime(tmp_path / name, (past, past))
    real_unlink = Path.unlink

    def unlink(self, *args, **kwargs):
        if self.name.startswith("b"):
            raise error(self.name)
        return real_unlink(self, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", unlink)
    cleanup_legacy_files()
    monkeypatch.undo()
    assert [p.name for p in tmp_path.iterdir()] == ["bbbbbbbbbbbb.png"]


# --- worker


def test_server_responds_while_a_model_runs_and_limits_the_queue(client, upload, monkeypatch):
    from backend.routers import background
    from backend.services import worker

    started, release = threading.Event(), threading.Event()

    def slow(path, **kwargs):
        started.set()
        release.wait(10)
        return png(Image.new("RGB", (5, 5)))

    monkeypatch.setattr(background, "remove_background", slow)
    monkeypatch.setattr(worker, "models", worker.Pool(workers=1, max_waiting=0, retry_after=30))
    image_id, other = upload(png(product_photo())), upload(png(product_photo()))
    results = []
    with client:
        post = lambda: results.append(client.post("/api/remove-bg", json={"image_id": image_id}))  # noqa: E731
        thread = threading.Thread(target=post)
        thread.start()
        try:
            assert started.wait(5)
            assert client.get("/api/health").status_code == 200
            assert_error(client.post("/api/remove-bg", json={"image_id": image_id}), 409, "already_processing")
            busy = client.post("/api/remove-bg", json={"image_id": other})
            assert_error(busy, 503, "overloaded")
            assert busy.headers["retry-after"] == "30"
        finally:
            release.set()
            thread.join(10)
    assert results[0].status_code == 200


def test_one_failed_photo_does_not_fail_the_batch(client, upload, monkeypatch):
    from backend.routers import background

    good, bad = upload(png(product_photo())), upload(png(product_photo()))

    def flaky(path, **kwargs):
        if bad in str(path):
            raise RuntimeError("model failed")
        return png(Image.new("RGB", (5, 5)))

    monkeypatch.setattr(background, "remove_background", flaky)
    res = client.post("/api/remove-bg/batch", json={"image_ids": [bad, good]})
    assert res.status_code == 200
    first, second = res.json()["results"]
    assert first["error"] == "processing failed" and second["versions"] == ["nobg"]


def test_image_deleted_during_processing_is_404(client, upload, monkeypatch, library):
    from backend.routers import background

    image_id = upload(png(product_photo()))

    def delete_first(path, **kwargs):
        library.delete_image("local", image_id)
        return b"late result"

    monkeypatch.setattr(background, "remove_background", delete_first)
    assert_error(client.post("/api/remove-bg", json={"image_id": image_id}), 404, "not_found")
    assert [p for p in library.root.iterdir() if p.is_dir()] == []



def test_single_photos_are_kept_7_days_by_default():
    import os

    from backend.services.library import SINGLE_RETENTION

    if "STUDIO_RETENTION_HOURS" not in os.environ:
        assert SINGLE_RETENTION == 7 * 24 * 3600
