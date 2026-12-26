import pytest

from backend.services import batch_work, bg_removal, model_process
from backend.services import library as library_module
from backend.services.library import Library

from .conftest import png, product_photo
from .test_safety import assert_error


@pytest.fixture
def photo(upload):
    return f"/api/images/{upload(png(product_photo()))}"


def run(library):
    return batch_work.process_next_photo(library)


def progress(body):
    return body["processing"], body["waiting_reason"], body["ahead"], (body["error"] or {}).get("code")


def test_cutout_is_made_after_the_request(client, library, photo):
    assert progress(client.get(f"{photo}/status").json()) == (False, None, 0, None)
    res = client.post(f"{photo}/cutout")
    assert res.status_code == 202 and progress(res.json()) == (True, "queue", 0, None)
    assert client.post(f"{photo}/cutout").status_code == 202
    assert_error(client.post("/api/remove-bg", json={"image_id": photo.rsplit("/", 1)[1]}), 409, "already_processing")
    assert run(library) is True and run(library) is False, "sending it twice makes one cutout"
    body = client.get(f"{photo}/status").json()
    assert progress(body) == (False, None, 0, None) and body["version_revisions"] == {"nobg": 1}
    again = client.post(f"{photo}/cutout")
    assert again.status_code == 200 and again.json() == body
    assert run(library) is False
    assert client.get(f"{photo}?revision=1").status_code == 200


def test_running_photo_shows_when_it_began(client, library, photo, monkeypatch):
    seen = []
    real = bg_removal.predict
    monkeypatch.setattr(bg_removal, "predict",
                        lambda *a, **k: seen.append(client.get(f"{photo}/status").json()) or real(*a, **k))
    client.post(f"{photo}/cutout")
    run(library)
    assert progress(seen[0]) == (True, None, 0, None) and seen[0]["started_at"].endswith("Z")
    assert client.get(f"{photo}/status").json()["started_at"] is None


def test_single_photos_go_first_in_the_order_sent(client, library, upload):
    batch = client.post("/api/batches", json={}).json()["id"]
    for key in "ab":
        client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))}, data={"client_key": key})
    first, second = (f"/api/images/{upload(png(product_photo()))}" for _ in range(2))
    job = library.claim()  # a batch photo is already running
    client.post(f"{second}/cutout")
    client.post(f"{first}/cutout")
    assert [progress(client.get(f"{p}/status").json())[2] for p in (second, first)] == [1, 2]
    library.release(job)
    done = []
    while run(library):
        done.append([client.get(f"{p}/status").json()["processing"] for p in (second, first)]
                    + [client.get(f"/api/batches/{batch}").json()["counts"]["done"]])
    assert done == [[False, True, 0], [False, False, 0], [False, False, 1], [False, False, 2]]


def test_queue_survives_restarts_but_not_a_crash_loop(client, library, photo, monkeypatch):
    client.post(f"{photo}/cutout")
    for attempt in range(2):
        assert library.claim() is not None
        library.close()  # the server stops while the photo is running
        library = Library(library.root)
        monkeypatch.setattr(library_module, "_library", library)
        library.recover()
        body = client.get(f"{photo}/status").json()
        assert progress(body) == ((True, "queue", 0, None) if attempt == 0 else (False, None, 0, "processing_failed"))
    assert client.post(f"{photo}/cutout").status_code == 202, "trying again by hand is possible"
    assert run(library) and client.get(f"{photo}/status").json()["versions"] == ["nobg"]
    library.close()


def test_photo_stays_queued_while_memory_is_short(client, library, photo, monkeypatch, caplog):
    caplog.set_level("INFO")
    memory = [False]
    monkeypatch.setattr(batch_work.fake_models, "enabled", lambda: False)
    monkeypatch.setattr(model_process.models, "has_memory", lambda model="cutout", box=False: memory[0])
    assert run(library) is False and "wait for memory" not in caplog.text, "nothing is waiting"
    client.post(f"{photo}/cutout")
    for _ in range(3):
        assert run(library) is False
    assert caplog.text.count("Photos wait for memory") == 1 and "MB available" in caplog.text
    assert progress(client.get(f"{photo}/status").json()) == (True, "low_memory", 0, None)
    memory[0] = True
    monkeypatch.setattr(batch_work.fake_models, "enabled", lambda: True)
    assert run(library) and client.get(f"{photo}/status").json()["versions"] == ["nobg"]


def test_upload_can_queue_the_photos_at_once(client, library):
    files = [("files", (f"{n}.png", png(product_photo()))) for n in "ab"] + [("files", ("bad.png", b"nope"))]
    body = client.post("/api/upload", files=files, data={"remove_bg": "true"}).json()
    assert [progress(i)[:3] for i in body["images"]] == [(True, "queue", 0), (True, "queue", 1)]
    assert len(body["errors"]) == 1
    while run(library):
        pass
    assert [i["versions"] for i in client.get("/api/images").json()["images"]] == [["nobg"], ["nobg"]]


def test_waiting_photo_can_be_withdrawn(client, library, photo):
    client.post(f"{photo}/cutout")
    assert progress(client.delete(f"{photo}/cutout").json()) == (False, None, 0, None)
    assert run(library) is False
    client.post(f"{photo}/cutout")
    job = library.claim()
    assert client.delete(f"{photo}/cutout").json()["processing"] is True, "a running one is finished"
    library.release(job)
    assert run(library) is True


def test_owner_and_backgrounds(client, photo):
    from backend.app import app
    from backend.routers.common import current_owner

    app.dependency_overrides[current_owner] = lambda: "someone-else"
    try:
        for res in (client.get(f"{photo}/status"), client.post(f"{photo}/cutout"), client.delete(f"{photo}/cutout")):
            assert_error(res, 404, "not_found")
    finally:
        app.dependency_overrides.clear()
    back = client.post("/api/backgrounds", files={"file": ("b.png", png(product_photo()))}).json()["image_id"]
    assert_error(client.post(f"/api/images/{back}/cutout"), 404, "not_found")
    assert client.post(f"{photo}/cutout", json={"model": "bria-rmbg"}).status_code == 422


def test_waiting_and_used_photos_are_not_deleted(client, library, upload):
    names = ["queued", "running", "opened", "edited", "listed"]
    urls = {name: f"/api/images/{upload(png(product_photo()), name)}" for name in names}
    client.post(f"{urls['running']}/cutout")
    assert library.claim() is not None
    client.post(f"{urls['queued']}/cutout")
    library._db.execute("UPDATE batches SET last_activity = last_activity - ?", (library_module.SINGLE_RETENTION + 1,))
    client.get(urls["opened"])
    client.put(f"{urls['edited']}/edit", json={"state": {"version": 1}, "base_revision": 0})
    client.get("/api/images")  # an open app does this all the time
    library.cleanup_expired()
    assert {i["filename"] for i in client.get("/api/images").json()["images"]} == {"queued", "running", "opened", "edited"}
