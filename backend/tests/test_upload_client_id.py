"""An upload's own id from the app (client_id): sending it again, even at the same time, makes no second photo,
even when every photo is called image.jpg (iPhone). Each listed photo says its client_id."""
import threading

import pytest

from .conftest import png, product_photo
from .test_safety import assert_error

ID = "9f86d081884c7d659a2feaa0c55ad015"  # 128 random bits as hex, as the app sends


def send(client, data, client_id, name="image.jpg", **fields):
    return client.post("/api/upload", files={"files": (name, data)}, data={"client_id": client_id, **fields})


def listed(client):
    return {i["image_id"]: i["client_id"] for i in client.get("/api/images").json()["images"]}


def test_sent_again_it_is_the_photo_that_arrived(client):
    data = png(product_photo())
    first = send(client, data, ID)
    assert first.status_code == 200, first.text
    image = first.json()["images"][0]
    assert "existing" not in image and image["client_id"] == ID
    assert listed(client) == {image["image_id"]: ID}
    again = send(client, data, ID, remove_bg="true")
    entry = again.json()["images"][0]
    assert entry["image_id"] == image["image_id"] and entry["existing"] is True
    assert listed(client) == {image["image_id"]: ID}, "no second photo"
    assert client.get(f"/api/images/{image['image_id']}/status").json()["processing"] is False, "nor queued again"


def test_two_at_once_make_one_photo(client):
    data, answers = png(product_photo()), []
    threads = [threading.Thread(target=lambda: answers.append(send(client, data, ID))) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    ids = {a.json()["images"][0]["image_id"] for a in answers}
    assert all(a.status_code == 200 for a in answers) and len(ids) == 1 and len(listed(client)) == 1


def test_same_name_different_ids_are_two_photos(client):
    a = send(client, png(product_photo((300, 200))), "aa11").json()["images"][0]["image_id"]
    b = send(client, png(product_photo((200, 300))), "bb22").json()["images"][0]["image_id"]
    assert a != b and listed(client) == {a: "aa11", b: "bb22"}


def test_without_a_client_id_nothing_changes(client):
    data = png(product_photo())
    for _ in range(2):
        assert client.post("/api/upload", files={"files": ("image.jpg", data)}).status_code == 200
    assert list(listed(client).values()) == [None, None]


def test_a_different_file_with_the_same_id_is_a_conflict(client):
    send(client, png(product_photo((300, 200))), ID)
    assert_error(send(client, png(product_photo((420, 300))), ID), 409, "key_conflict")


@pytest.mark.parametrize("bad", ["x" * 65, "has space", "../etc", "under_score", "é"])
def test_a_client_id_is_short_and_plain(client, bad):
    assert_error(send(client, png(product_photo()), bad), 422, "invalid_client_id")


def test_one_file_per_client_id(client):
    files = [("files", ("image.jpg", png(product_photo()))), ("files", ("image.jpg", png(product_photo())))]
    assert_error(client.post("/api/upload", files=files, data={"client_id": ID}), 422, "invalid_client_id")


def test_after_a_delete_it_is_a_new_photo_and_the_old_one_is_not_revived(client, monkeypatch):
    from backend.services import library as library_module

    monkeypatch.setattr(library_module, "UNDO_DELETE_SECONDS", 30)  # the real window: an Undo is still possible
    data = png(product_photo())
    old = send(client, data, ID).json()["images"][0]["image_id"]
    assert client.delete(f"/api/images/{old}").status_code in (200, 204)
    new = send(client, data, ID).json()["images"][0]
    assert new["image_id"] != old and "existing" not in new
    assert client.post(f"/api/images/{old}/restore").status_code == 200, "Undo still brings the old one back"
    assert listed(client) == {old: None, new["image_id"]: ID}, "both kept; the id stays with the new photo"
    again = send(client, data, ID).json()["images"][0]
    assert again["image_id"] == new["image_id"] and again["existing"], "and a retry still finds the new one"


def test_did_these_arrive(client):
    a = send(client, png(product_photo((300, 200))), "aa11").json()["images"][0]["image_id"]
    b = send(client, png(product_photo((200, 300))), "bb22").json()["images"][0]["image_id"]
    client.post("/api/upload", files={"files": ("image.jpg", png(product_photo()))})  # one without an id

    def asked(*ids):
        res = client.get("/api/images", params=[("client_id", i) for i in ids])
        assert res.status_code == 200, res.text
        return {i["image_id"]: i["client_id"] for i in res.json()["images"]}
    assert asked("aa11") == {a: "aa11"}
    assert asked("aa11", "bb22", "never-sent") == {a: "aa11", b: "bb22"}, "only those that arrived"
    assert asked("never-sent") == {}
    assert len(client.get("/api/images").json()["images"]) == 3, "without the filter, everything as before"
    client.delete(f"/api/images/{a}")
    assert asked("aa11", "bb22") == {b: "bb22"}, "a deleted one hasn't arrived"


def test_only_the_owners_own(client):
    from backend.app import app
    from backend.routers import common

    send(client, png(product_photo()), "aa11")
    app.dependency_overrides[common.current_owner] = lambda: "someone-else"
    try:
        assert client.get("/api/images", params={"client_id": "aa11"}).json()["images"] == []
    finally:
        app.dependency_overrides.clear()


def test_the_filter_is_checked(client):
    assert_error(client.get("/api/images", params={"client_id": "bad id"}), 422, "invalid_client_id")
    too_many = [("client_id", f"id{n}") for n in range(201)]
    assert_error(client.get("/api/images", params=too_many), 422, "invalid_client_id")
