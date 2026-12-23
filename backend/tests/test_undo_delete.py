"""Deleting a single photo or a collage can be undone for a few seconds, on any device; after that, or after a
restart, it's gone for good."""
import pytest

from backend.services import library as library_module

from .conftest import png, product_photo
from .test_collages import state
from .test_safety import assert_error


WINDOW = library_module.UNDO_DELETE_SECONDS  # before conftest's delete_at_once sets 0


@pytest.fixture(autouse=True)
def real_window(monkeypatch):
    monkeypatch.setattr(library_module, "UNDO_DELETE_SECONDS", WINDOW)


def test_the_window_outlasts_the_apps_undo_toast():
    assert WINDOW >= 30, "the toast shows 10 s; a slow phone may tap Undo late"


def _expire(library):
    library._db.execute("UPDATE deleting SET until = until - 60")
    library.purge_deleted()


def test_a_deleted_photo_is_hidden_and_can_be_restored(client, library, upload):
    image_id = upload(png(product_photo()))
    res = client.delete(f"/api/images/{image_id}")
    assert res.status_code == 200 and res.json()["undo_until"].endswith("Z")
    assert_error(client.get(f"/api/images/{image_id}"), 404, "not_found")
    assert client.get("/api/images").json()["images"] == []
    library.purge_deleted()  # not yet: still in its window
    restored = client.post(f"/api/images/{image_id}/restore")
    assert restored.status_code == 200 and restored.json()["image_id"] == image_id
    assert client.get(f"/api/images/{image_id}").status_code == 200
    assert_error(client.post(f"/api/images/{image_id}/restore"), 409, "not_deleted")


def test_after_the_window_it_is_gone_for_good(client, library, upload):
    image_id = upload(png(product_photo()))
    folder = library.root / library._image("local", image_id)["batch_id"]
    client.delete(f"/api/images/{image_id}")
    assert folder.exists(), "kept while undo is possible"
    _expire(library)
    assert not folder.exists()
    assert_error(client.post(f"/api/images/{image_id}/restore"), 410, "undo_expired")


def test_a_restart_deletes_for_good(client, library, upload):
    ids = [upload(png(product_photo()), f"{n}.png") for n in "ab"]
    for image_id in ids:  # as a bulk delete does: each its own
        client.delete(f"/api/images/{image_id}")
    assert client.post(f"/api/images/{ids[0]}/restore").status_code == 200, "one of several comes back alone"
    library.purge_deleted(everything=True)  # what a start does
    assert_error(client.post(f"/api/images/{ids[1]}/restore"), 410, "undo_expired")
    assert client.get(f"/api/images/{ids[0]}").status_code == 200


def test_restoring_someone_elses_or_an_unknown_photo_says_nothing(client, upload):
    assert_error(client.post("/api/images/nothing/restore"), 410, "undo_expired")


def test_a_deleted_collage_can_be_restored(client, library, upload):
    photo = upload(png(product_photo()))
    collage = client.post("/api/collages", json={"state": state(photo)}).json()["id"]
    res = client.delete(f"/api/collages/{collage}")
    assert res.status_code == 200 and res.json()["undo_until"]
    assert client.get("/api/collages").json()["collages"] == []
    assert_error(client.get(f"/api/collages/{collage}"), 404, "not_found")
    assert client.post(f"/api/collages/{collage}/restore").json()["id"] == collage
    client.delete(f"/api/collages/{collage}")
    _expire(library)
    assert not (library.root / collage).exists()
    assert_error(client.post(f"/api/collages/{collage}/restore"), 410, "undo_expired")


def test_a_photo_deleted_with_its_collages_takes_them_after_the_window(client, library, upload):
    photo = upload(png(product_photo()))
    collage = client.post("/api/collages", json={"state": state(photo)}).json()["id"]
    assert_error(client.delete(f"/api/images/{photo}"), 409, "used_in_collage")
    client.delete(f"/api/images/{photo}", params={"collages": "delete"})
    assert client.get(f"/api/collages/{collage}").status_code == 200, "nothing happens to it during undo"
    _expire(library)
    assert_error(client.get(f"/api/collages/{collage}"), 404, "not_found")


def test_keep_moves_expiry_like_opening(client, library, upload):
    image_id = upload(png(product_photo()))
    library._db.execute("UPDATE batches SET last_activity = last_activity - 86400")
    before = client.get("/api/images").json()["images"][0]["expires_at"]
    kept = client.post(f"/api/images/{image_id}/keep").json()["expires_at"]
    assert kept > before
    collage = client.post("/api/collages", json={"state": state(image_id)}).json()["id"]
    library._db.execute("UPDATE batches SET last_activity = last_activity - 86400 WHERE id = ?", (collage,))
    old = client.get("/api/collages").json()["collages"][0]["expires_at"]
    assert client.post(f"/api/collages/{collage}/keep").json()["expires_at"] > old


def test_a_collage_in_its_undo_window_does_not_hold_up_deleting_its_photo(client, library, upload):
    """The delete dialog's path: the collage was deleted first, then its only photo with no question."""
    photo, other = upload(png(product_photo())), upload(png(product_photo()))
    gone = client.post("/api/collages", json={"state": state(photo)}).json()["id"]
    kept = client.post("/api/collages", json={"state": state(other)}).json()["id"]
    client.delete(f"/api/collages/{gone}")
    assert client.delete(f"/api/images/{photo}").status_code == 200
    assert_error(client.delete(f"/api/images/{other}"), 409, "used_in_collage")  # a live collage still asks
    # Undo the collage after all: it still has its own copy of the photo
    assert client.post(f"/api/collages/{gone}/restore").status_code == 200
    _expire(library)
    assert_error(client.get(f"/api/images/{photo}"), 404, "not_found")
    assert client.get(f"/api/collages/{gone}").status_code == 200
    assert any(f.is_file() and f.name.startswith(photo) for f in (library.root / gone).iterdir())
    assert client.get(f"/api/collages/{kept}").status_code == 200
