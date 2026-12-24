import pytest

from backend.services import library as library_module
from backend.services import model_process
from backend.services.library import Library

from .conftest import png, product_photo
from .test_safety import assert_error

STATE = {"version": 1, "crop": {"x": 0.25, "width": 0.5}, "texts": [{"text": "Très bon 👍"}], "later": [1, None, True]}


def put(client, url, state, base):
    return client.put(f"{url}/edit", json={"state": state, "base_revision": base})


@pytest.fixture(params=["single", "batch"])
def photo(request, client, upload):
    """URL of a photo, alone and in a batch."""
    if request.param == "single":
        return f"/api/images/{upload(png(product_photo()))}"
    batch = client.post("/api/batches", json={}).json()["id"]
    res = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                      data={"client_key": "a"})
    return f"/api/batches/{batch}/photos/{res.json()['id']}"


def test_edit_is_returned_unchanged_and_conflicts_are_refused(client, photo):
    assert client.get(f"{photo}/edit").json() == {"revision": 0, "state": None, "picture": 0}
    assert put(client, photo, STATE, 0).json() == {"revision": 1, "picture": 0}
    assert client.get(f"{photo}/edit").json() == {"revision": 1, "state": STATE, "picture": 0}
    # A second tab that still has the unedited photo
    assert_error(put(client, photo, {"version": 1}, 0), 409, "edit_conflict")
    assert client.get(f"{photo}/edit").json()["state"] == STATE
    assert put(client, photo, None, 1).json() == {"revision": 2, "picture": 0}
    assert client.get(f"{photo}/edit").json() == {"revision": 2, "state": None, "picture": 0}


def test_unusable_edits_are_refused(client, photo, monkeypatch):
    assert_error(put(client, photo, {"version": 4}, 0), 422, "unknown_edit_version")
    assert_error(put(client, photo, {}, 0), 422, "unknown_edit_version")
    res = client.put(f"{photo}/edit", content='{"state": {"version": 1, "x": NaN}, "base_revision": 0}',
                     headers={"content-type": "application/json"})
    assert_error(res, 422, "invalid_edit")
    monkeypatch.setattr(library_module, "MAX_EDIT_BYTES", 50)
    assert_error(put(client, photo, STATE, 0), 413, "edit_too_large")
    assert client.get(f"{photo}/edit").json()["revision"] == 0


def test_edit_belongs_to_its_owner(client, photo):
    from backend.app import app
    from backend.routers.common import current_owner

    put(client, photo, STATE, 0)
    app.dependency_overrides[current_owner] = lambda: "someone-else"
    try:
        assert_error(client.get(f"{photo}/edit"), 404, "not_found")
        assert_error(put(client, photo, {"version": 1}, 1), 404, "not_found")
    finally:
        app.dependency_overrides.clear()
    assert client.get(f"{photo}/edit").json()["state"] == STATE


def test_edit_survives_a_restart_and_goes_with_the_photo(client, photo, library, monkeypatch):
    put(client, photo, STATE, 0)
    library.close()
    reopened = Library(library.root)
    monkeypatch.setattr(library_module, "_library", reopened)
    assert client.get(f"{photo}/edit").json() == {"revision": 1, "state": STATE, "picture": 0}
    client.delete(photo)
    assert_error(client.get(f"{photo}/edit"), 404, "not_found")
    assert reopened._one("SELECT COUNT(*) n FROM edits")["n"] == 0
    reopened.close()


def test_edit_revision_is_listed(client, upload):
    i = upload(png(product_photo()))
    put(client, f"/api/images/{i}", STATE, 0)
    image = client.get("/api/images").json()["images"][0]
    assert (image["edit_revision"], image["width"], image["height"]) == (1, 200, 200)
    batch = client.post("/api/batches", json={}).json()["id"]
    p = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                    data={"client_key": "a"}).json()
    before = client.get(f"/api/batches/{batch}").json()["revision"]
    put(client, f"/api/batches/{batch}/photos/{p['id']}", STATE, 0)
    changed = client.get(f"/api/batches/{batch}?since={before}").json()["photos"]
    assert [c["edit_revision"] for c in changed] == [1]


def test_cutout_used_by_a_saved_edit_is_kept(client, upload, monkeypatch):
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 2)
    i = upload(png(product_photo()))
    for n in range(2):
        client.post("/api/remove-bg", json={"image_id": i})
    put(client, f"/api/images/{i}", {"version": 1, "source": {"cutoutRevision": 2}}, 0)
    for n in range(3):
        client.post("/api/remove-bg", json={"image_id": i})
    status = [client.get(f"/api/images/{i}?revision={r}").status_code for r in range(1, 6)]
    assert status == [200, 200, 404, 404, 200]


def test_client_can_see_how_background_removal_went(client, upload, library, monkeypatch):
    from backend.routers import background

    i = upload(png(product_photo()))

    def entry():
        return client.get("/api/images").json()["images"][0]

    seen = []
    real = background.remove_background
    monkeypatch.setattr(background, "remove_background", lambda *a, **k: seen.append(library.image_info("local", i)) or real(*a, **k))
    assert (entry()["processing"], entry()["error"]) == (False, None)
    body = client.post("/api/remove-bg", json={"image_id": i}).json()
    assert seen[0]["processing"] is True and body["processing"] is False and entry()["error"] is None

    def low_memory(*a, **k):
        raise model_process.LowMemory

    monkeypatch.setattr(background, "remove_background", low_memory)
    assert_error(client.post("/api/remove-bg", json={"image_id": i}), 503, "low_memory")
    assert entry()["processing"] is False and entry()["error"]["code"] == "low_memory"

    # The server stops in the middle
    library.set_processing("local", i, True)
    library.recover()
    assert entry()["processing"] is False
    assert entry()["error"]["code"] == "interrupted" and entry()["error"]["retryable"] is True
    assert library.claim() is None
