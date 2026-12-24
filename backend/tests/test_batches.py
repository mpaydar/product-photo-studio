import io
import sqlite3
import threading
import time
import zipfile

import numpy as np
import pytest
from PIL import Image

from backend.services import batch_work, bg_removal
from backend.services import library as library_module
from backend.services.library import Library

from .conftest import RED, png, product_photo
from .test_safety import assert_error, jpeg


@pytest.fixture
def batch(client):
    res = client.post("/api/batches", json={})
    assert res.status_code == 201
    return res.json()["id"]


@pytest.fixture
def add(client):
    def _add(batch_id, key="k1", data=None, name="mug.png", **fields):
        return client.post(f"/api/batches/{batch_id}/photos", files={"file": (name, data or png(product_photo()))},
                           data={"client_key": key, **fields})
    return _add


def get(client, batch_id, **params):
    res = client.get(f"/api/batches/{batch_id}", params=params)
    assert res.status_code == 200, res.text
    return res.json()


def run_all(library):
    while batch_work.process_next_photo(library):
        pass


@pytest.fixture
def break_model(monkeypatch):
    """Makes the model fail for the next N calls."""
    real, left = bg_removal.predict, [0]

    def flaky(path, **kwargs):
        if left[0] > 0:
            left[0] -= 1
            raise RuntimeError("model failed")
        return real(path, **kwargs)

    monkeypatch.setattr(bg_removal, "predict", flaky)
    return lambda n: left.__setitem__(0, n)


def test_upload_process_and_download(client, batch, add, library):
    res = add(batch, name="mug.jpg", data=jpeg(product_photo()), relative_path="shelf/mug.jpg")
    assert res.status_code == 201
    photo = res.json()
    assert (photo["state"], photo["width"], photo["relative_path"]) == ("waiting", 200, "shelf/mug.jpg")
    assert photo["cutout_url"] is None and photo["taken_at"] is None
    assert get(client, batch)["status"] == "active"

    run_all(library)
    state = get(client, batch)
    assert state["status"] == "done" and state["expires_at"] and state["counts"]["done"] == 1
    photo = state["photos"][0]
    assert photo["version_revisions"] == {"nobg": 1}
    cutout = Image.open(io.BytesIO(client.get(photo["cutout_url"]).content))
    assert cutout.size == (200, 200) and cutout.getpixel((5, 5)) == (0, 0, 0, 0)
    res = client.get(photo["cutout_thumb_url"])
    assert res.headers["content-type"] == "image/webp"
    thumb = Image.open(io.BytesIO(res.content))
    assert thumb.format == "WEBP" and thumb.mode == "RGBA"

    res = client.post(f"/api/batches/{batch}/exports", json={"marketplaces": ["ebay"]})
    assert res.status_code == 202
    url = f"/api/batches/{batch}/exports/{res.json()['id']}"
    assert_error(client.get(url + "/download"), 409, "not_ready")
    assert batch_work.build_next_export(library)
    export = client.get(url).json()
    assert (export["status"], export["done"], export["total"]) == ("done", 1, 1)
    zf = zipfile.ZipFile(io.BytesIO(client.get(export["download_url"]).content))
    assert zf.namelist() == ["mug.jpg"]
    img = Image.open(io.BytesIO(zf.read("mug.jpg")))
    assert img.size == (1600, 1600) and img.format == "JPEG"
    assert min(img.getpixel((5, 5))) > 250 and abs(img.getpixel((800, 800))[0] - RED[0]) < 8


def test_same_key_returns_the_existing_photo_or_conflicts(client, batch, add):
    first = add(batch).json()
    again = add(batch)
    assert again.status_code == 200 and again.json()["id"] == first["id"]
    assert_error(add(batch, data=png(product_photo((90, 90)))), 409, "key_conflict")
    assert get(client, batch)["counts"]["total"] == 1


def test_batch_survives_a_restart(client, batch, add, library, monkeypatch):
    finished = add(batch, "z").json()["id"]
    run_all(library)
    add(batch, "a")
    add(batch, "b")
    library.claim()  # the server stops while this photo is being processed
    before = get(client, batch)
    library.close()
    reopened = Library(library.root)
    monkeypatch.setattr(library_module, "_library", reopened)
    reopened.recover()
    after = get(client, batch)
    assert after["counts"]["waiting"] == 2 and after["revision"] > before["revision"]
    run_all(reopened)
    state = get(client, batch)
    assert state["counts"]["done"] == 3
    assert state["photos"][0]["id"] == finished
    assert state["photos"][0]["version_revisions"] == {"nobg": 1}, "finished photos are not redone"
    reopened.close()


def test_photo_that_keeps_crashing_the_server_is_given_up(client, batch, add, library):
    add(batch)
    for _ in range(2):
        assert library.claim()
        library.recover()
    assert library.claim() is None
    assert get(client, batch)["photos"][0]["error"]["code"] == "processing_failed"


def test_one_automatic_retry_then_manual_retry(client, batch, add, library, break_model):
    photo = add(batch).json()
    break_model(1)
    run_all(library)
    assert get(client, batch)["counts"]["done"] == 1

    second = add(batch, "k2").json()
    break_model(2)
    run_all(library)
    state = get(client, batch)
    assert state["counts"] == {"waiting": 0, "working": 0, "done": 1, "failed": 1, "cancelled": 0, "total": 2}
    assert state["photos"][1]["error"]["retryable"] is True
    url = f"/api/batches/{batch}/photos"
    assert_error(client.post(f"{url}/{photo['id']}/retry"), 409, "not_retryable")
    assert client.post(f"{url}/{second['id']}/retry").json()["state"] == "waiting"
    run_all(library)
    assert get(client, batch)["status"] == "done"


def test_unreadable_source_cannot_be_retried(client, batch, add, library):
    photo = add(batch).json()
    library.photo_file("local", batch, photo["id"], "original").write_bytes(b"damaged")
    run_all(library)
    error = get(client, batch)["photos"][0]["error"]
    assert error["code"] == "source_unreadable" and error["retryable"] is False
    client.post(f"/api/batches/{batch}/retry-failed")
    assert get(client, batch)["counts"]["failed"] == 1


def test_small_batch_does_not_wait_for_a_big_one(client, add, library):
    big, small = (client.post("/api/batches", json={}).json()["id"] for _ in range(2))
    for i in range(4):
        add(big, f"b{i}")
    add(small, "s")
    order = [library.claim().batch_id for _ in range(3)]
    assert small in order[:2] and order.count(big) == 2


def test_pause_resume_and_cancel(client, batch, add, library):
    for key in "abc":
        add(batch, key)
    batch_work.process_next_photo(library)
    assert client.post(f"/api/batches/{batch}/pause").json()["status"] == "paused"
    assert batch_work.process_next_photo(library) is False
    assert client.post(f"/api/batches/{batch}/resume").json()["status"] == "active"
    running = library.claim()
    state = client.post(f"/api/batches/{batch}/cancel").json()
    assert state["status"] == "cancelled" and state["counts"]["cancelled"] == 1
    library.fail(running, "processing_failed")
    assert batch_work.process_next_photo(library) is False
    assert get(client, batch)["counts"]["done"] == 1
    assert client.post(f"/api/batches/{batch}/exports", json={"marketplaces": ["ebay"]}).status_code == 202
    assert_error(add(batch, "d"), 409, "batch_cancelled")
    assert_error(client.post(f"/api/batches/{batch}/resume"), 409, "batch_cancelled")


def test_changes_only_polling(client, batch, add, library):
    first, second = add(batch, "a").json(), add(batch, "b").json()
    revision = get(client, batch)["revision"]
    assert get(client, batch, since=revision)["photos"] == []
    batch_work.process_next_photo(library)
    client.delete(f"/api/batches/{batch}/photos/{second['id']}")
    changes = get(client, batch, since=revision)
    assert changes["full"] is False and changes["removed_ids"] == [second["id"]]
    assert [p["id"] for p in changes["photos"]] == [first["id"]]
    assert get(client, batch, since=10_000)["full"] is True


def test_photo_removed_while_processing_leaves_nothing_behind(client, batch, add, library):
    photo = add(batch).json()
    job = library.claim()
    assert client.delete(f"/api/batches/{batch}/photos/{photo['id']}").status_code == 204
    library.submit(job, b"cutout", b"thumb", 1.0)
    assert get(client, batch)["photos"] == []
    assert list((library.root / batch).iterdir()) == []


def test_batch_deleted_during_processing_and_export_leaves_nothing(client, batch, add, library, monkeypatch):
    add(batch, "a")
    run_all(library)
    add(batch, "b")
    real_remove, real_render = bg_removal.predict, batch_work.render_for_marketplace

    def delete_then(real):
        def run(*args, **kwargs):
            result = real(*args, **kwargs)
            assert client.delete(f"/api/batches/{target[0]}").status_code == 204
            return result
        return run

    target = [batch]
    monkeypatch.setattr(bg_removal, "predict", delete_then(real_remove))
    run_all(library)
    assert not (library.root / batch).exists()
    assert client.get(f"/api/batches/{batch}").status_code == 404

    monkeypatch.setattr(bg_removal, "predict", real_remove)
    target[0] = client.post("/api/batches", json={}).json()["id"]
    add(target[0])
    run_all(library)
    client.post(f"/api/batches/{target[0]}/exports", json={"marketplaces": ["ebay"]})
    monkeypatch.setattr(batch_work, "render_for_marketplace", delete_then(real_render))
    batch_work.build_next_export(library)
    assert not (library.root / target[0]).exists()
    assert library._one("SELECT COUNT(*) n FROM photos")["n"] == 0
    assert library._one("SELECT COUNT(*) n FROM exports")["n"] == 0


def test_cleanup_removes_folders_without_a_record(client, batch, add, library):
    add(batch)
    (library.root / "leftover").mkdir()
    (library.root / "leftover" / "a.png").write_bytes(b"x")
    library.cleanup_expired()
    assert not (library.root / "leftover").exists()
    assert (library.root / batch).exists()


def free_from_other_threads(library):
    result = []

    def try_lock():
        if library._lock.acquire(timeout=1):
            library._lock.release()
            result.append(True)

    thread = threading.Thread(target=try_lock)
    thread.start()
    thread.join()
    return result == [True]


def test_locked_database_does_not_hang_other_threads(library):
    library._db.execute("PRAGMA busy_timeout = 10")
    other = sqlite3.connect(library.root / "library.db", isolation_level=None)
    other.execute("BEGIN IMMEDIATE")
    with pytest.raises(sqlite3.OperationalError, match="locked"):
        library.create_batch("local", "m", ["ebay"], None)
    assert free_from_other_threads(library)
    other.execute("ROLLBACK")
    other.close()
    library.batch("local", library.create_batch("local", "m", ["ebay"], None))


def test_failed_commit_is_rolled_back_and_later_work_is_saved(library, monkeypatch):
    real = library._db

    class FailingCommit:
        def __getattr__(self, name):
            return getattr(real, name)

        def execute(self, sql, *args):
            if sql == "COMMIT":
                raise sqlite3.OperationalError("disk I/O error")
            return real.execute(sql, *args)

    monkeypatch.setattr(library, "_db", FailingCommit())
    with pytest.raises(sqlite3.OperationalError, match="disk"):
        library.create_batch("local", "m", ["ebay"], None)
    monkeypatch.setattr(library, "_db", real)
    assert not real.in_transaction
    saved = library.create_batch("local", "m", ["ebay"], None)
    reader = sqlite3.connect(library.root / "library.db")
    assert reader.execute("SELECT id FROM batches").fetchall() == [(saved,)]
    reader.close()


def test_removing_a_photo_deletes_zips_that_may_contain_it(client, batch, add, library, monkeypatch):
    photos = [add(batch, key).json()["id"] for key in "abc"]
    run_all(library)

    def export():
        return client.post(f"/api/batches/{batch}/exports", json={"marketplaces": ["ebay"]}).json()["id"]

    built = export()
    batch_work.build_next_export(library)
    client.delete(f"/api/batches/{batch}/photos/{photos[0]}")
    assert_error(client.get(f"/api/batches/{batch}/exports/{built}/download"), 404, "not_found")

    running, real = export(), batch_work.render_for_marketplace

    def remove_then_render(*args, **kwargs):
        data = real(*args, **kwargs)
        client.delete(f"/api/batches/{batch}/photos/{photos[1]}")
        return data

    monkeypatch.setattr(batch_work, "render_for_marketplace", remove_then_render)
    batch_work.build_next_export(library)
    assert_error(client.get(f"/api/batches/{batch}/exports/{running}"), 404, "not_found")
    assert list((library.root / batch).glob("export-*")) == []


def test_owner_is_checked_everywhere(client, batch, add, library):
    from backend.app import app
    from backend.routers.common import current_owner

    photo = add(batch).json()["id"]
    run_all(library)
    export = client.post(f"/api/batches/{batch}/exports", json={"marketplaces": ["ebay"]}).json()["id"]
    batch_work.build_next_export(library)
    app.dependency_overrides[current_owner] = lambda: "someone-else"
    try:
        assert client.get("/api/batches").json() == {"batches": []}
        base, body = f"/api/batches/{batch}", {"marketplaces": ["ebay"]}
        calls = [
            ("GET", base, None), ("PATCH", base, body), ("DELETE", base, None),
            *(("POST", f"{base}/{action}", None) for action in ("pause", "resume", "cancel", "retry-failed")),
            ("DELETE", f"{base}/photos/{photo}", None), ("POST", f"{base}/photos/{photo}/retry", None),
            *(("GET", f"{base}/photos/{photo}/{kind}", None) for kind in ("original", "thumb", "cutout", "cutout-thumb")),
            ("POST", f"{base}/exports", body), ("GET", f"{base}/exports/{export}", None),
            ("GET", f"{base}/exports/{export}/download", None),
        ]
        for method, url, json in calls:
            assert_error(client.request(method, url, json=json), 404, "not_found")
        assert_error(add(batch, "x"), 404, "not_found")
    finally:
        app.dependency_overrides.clear()
    assert get(client, batch)["counts"]["done"] == 1


def test_upload_limits(client, batch, add, monkeypatch):
    assert_error(add(batch, data=b"nope"), 415, "unsupported_type")
    monkeypatch.setattr(library_module, "MAX_BATCH_BYTES", 100)
    assert_error(add(batch), 409, "batch_full")
    monkeypatch.undo()


def test_photo_count_and_disk_limits(client, batch, add, monkeypatch):
    add(batch, "a")
    monkeypatch.setattr(library_module, "MAX_PHOTOS", 1)
    assert_error(add(batch, "b"), 409, "batch_full")
    monkeypatch.setattr(library_module, "MAX_PHOTOS", 10)
    monkeypatch.setattr(library_module, "MIN_FREE_BYTES", 10**18)
    assert_error(add(batch, "b"), 507, "storage_full")


def test_large_photo_is_scaled_down_upright_with_its_date(client, batch, add, monkeypatch):
    monkeypatch.setattr(batch_work, "WORKING_PIXELS", 5_000)
    exif = Image.Exif()
    exif[0x0112] = 6
    exif.get_ifd(0x8769)[0x9003] = "2026:12:20 10:11:12"
    exif.get_ifd(0x8769)[0x9011] = "-05:00"
    photo = add(batch, data=jpeg(product_photo((200, 100)), exif=exif)).json()
    assert (photo["width"], photo["height"]) == (50, 100)
    assert photo["taken_at"] == "2026-12-20T10:11:12-05:00"
    assert Image.open(io.BytesIO(client.get(photo["original_url"]).content)).size == (50, 100)


def test_export_names_skips_and_snapshot(client, batch, add, library, break_model):
    add(batch, "a", name="My Mug.png")
    add(batch, "b", name="my mug.png")
    removed = add(batch, "c", name="../../etc/passwd.png").json()
    run_all(library)
    add(batch, "d")
    break_model(2)
    run_all(library)
    add(batch, "e")
    export = client.post(f"/api/batches/{batch}/exports", json={"marketplaces": ["ebay"], "format": "webp"}).json()
    assert export["skipped_counts"] == {"failed": 1, "not_processed": 1, "left_out": 0, "edit_not_drawn": 0}
    client.delete(f"/api/batches/{batch}/photos/{removed['id']}")
    batch_work.build_next_export(library)
    export = client.get(f"/api/batches/{batch}/exports/{export['id']}").json()
    assert export["status"] == "done" and export["skipped_counts"]["left_out"] == 1
    assert (export["done"], export["total"]) == (2, 2)
    zf = zipfile.ZipFile(io.BytesIO(client.get(export["download_url"]).content))
    assert zf.namelist() == ["My-Mug.webp", "my-mug_2.webp"]


def test_names_never_escape_the_zip(client, batch, add, library):
    for n, name in enumerate(("../../a.png", "C:\\x\\b.png", "/etc/c", "...")):
        assert add(batch, str(n), name=name).status_code == 201
    run_all(library)
    batch_row = library._one("SELECT * FROM batches")
    photos = library._all("SELECT * FROM photos ORDER BY position")
    used = set()
    names = [batch_work.unique_name(n, "jpg", used) for n in library._zip_names(batch_row, photos).values()]
    assert names == ["a.jpg", "b.jpg", "c.jpg", "photo.jpg"]
    assert batch_work.unique_name("../../SKU/1", "jpg", used) == "SKU-1.jpg"


def test_largest_ebay_jpg_is_under_their_12_mb_limit(tmp_path):
    noise = np.random.default_rng(0).integers(0, 256, (1600, 1600, 3), np.uint8)
    Image.fromarray(noise).save(tmp_path / "noise.png")
    data = batch_work.render_for_marketplace(tmp_path / "noise.png", "ebay", {"padding": 0}, "jpg")
    assert Image.open(io.BytesIO(data)).size == (1600, 1600)
    assert len(data) < 12_000_000


def test_look_changes_the_export_but_amazon_stays_white(client, add, library):
    body = {"marketplaces": ["ebay"], "look": {"background": "#0000ff", "shadow": False}}
    batch_id = client.post("/api/batches", json=body).json()["id"]
    add(batch_id)
    run_all(library)
    for marketplace, corner in (("ebay", (0, 0, 255)), ("amazon", (255, 255, 255))):
        res = client.post(f"/api/batches/{batch_id}/exports", json={"marketplaces": [marketplace], "format": "png"})
        batch_work.build_next_export(library)
        data = client.get(f"/api/batches/{batch_id}/exports/{res.json()['id']}/download").content
        zf = zipfile.ZipFile(io.BytesIO(data))
        assert Image.open(io.BytesIO(zf.read(zf.namelist()[0]))).getpixel((3, 3)) == corner


def test_expiry(client, add, library):
    finished, unfinished, recent = (client.post("/api/batches", json={}).json()["id"] for _ in range(3))
    for batch_id in (finished, recent):
        add(batch_id)
    run_all(library)
    add(unfinished)

    def age(batch_id, days):
        library._db.execute("UPDATE batches SET last_activity = ? WHERE id = ?", (time.time() - days * 86400, batch_id))

    age(finished, 8), age(unfinished, 8)
    library.cleanup_expired()
    assert {b["id"] for b in client.get("/api/batches").json()["batches"]} == {unfinished, recent}
    assert not (library.root / finished).exists()
    age(unfinished, 31)
    library.cleanup_expired()
    assert {b["id"] for b in client.get("/api/batches").json()["batches"]} == {recent}


def test_background_worker_runs_with_the_app(client):
    with client:
        batch_id = client.post("/api/batches", json={}).json()["id"]
        client.post(f"/api/batches/{batch_id}/photos", files={"file": ("a.png", png(product_photo()))},
                    data={"client_key": "a"})
        deadline = time.time() + 10
        while get(client, batch_id)["status"] != "done" and time.time() < deadline:
            time.sleep(0.05)
        assert get(client, batch_id)["counts"]["done"] == 1
        export = client.post(f"/api/batches/{batch_id}/exports", json={"marketplaces": ["ebay"]}).json()
        url = f"/api/batches/{batch_id}/exports/{export['id']}"
        while client.get(url).json()["status"] != "done" and time.time() < deadline:
            time.sleep(0.05)
        assert client.get(url).json()["status"] == "done"


def test_a_batch_stored_with_another_model_runs_lite(client, library, batch, add, monkeypatch):
    """A batch saved before requests were limited to lite still runs lite, never rembg's unchecked download."""
    with library._tx() as db:
        db.execute("UPDATE batches SET model = 'birefnet-general' WHERE id = ?", (batch,))
    assert add(batch).status_code in (200, 201)
    asked, real = [], bg_removal.predict
    monkeypatch.setattr(bg_removal, "predict", lambda path, model=bg_removal.DEFAULT_MODEL: asked.append(model) or real(path, model))
    run_all(library)
    assert asked == ["birefnet-general-lite"]


def test_without_the_pinned_model_photos_wait_and_nothing_fails(client, library, batch, add, monkeypatch, caplog):
    monkeypatch.setattr(bg_removal, "UNPINNED_FOR_TESTS", False)
    monkeypatch.setattr(bg_removal, "LITE_FILE", None)
    assert add(batch).status_code in (200, 201)
    with caplog.at_level("ERROR"):
        assert batch_work.process_next_photo(library) is False
        assert batch_work.process_next_photo(library) is False
    assert [r.getMessage() for r in caplog.records if "Photos wait" in r.getMessage()] == [
        "Photos wait: STUDIO_MODEL_FILE is not set: cutouts need the pinned birefnet-general-lite file"
        f" (sha256 {bg_removal.LITE_SHA256})"], "said once, plainly"
    photo = get(client, batch)["photos"][0]
    assert photo["state"] == "waiting" and not photo.get("error")
    monkeypatch.setattr(bg_removal, "UNPINNED_FOR_TESTS", True)  # set up again: it runs
    run_all(library)
    assert get(client, batch)["photos"][0]["state"] == "done"
