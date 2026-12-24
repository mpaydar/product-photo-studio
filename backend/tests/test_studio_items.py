"""Items, step 1 (UX Items §7, backend-items-proposal-2026-12-22): a single photo's own batch is its item, which
may now hold more photos. Old photo URLs keep working; the listing is the item's; only the main photo is cut out."""
import sqlite3

import pytest

from backend.services import batch_work
from backend.services import library as library_module
from backend.services.library import Library

from .conftest import png, product_photo
from .test_collages import state
from .test_safety import assert_error


@pytest.fixture(autouse=True)
def items_on(monkeypatch):
    monkeypatch.setenv("STUDIO_ITEMS", "1")


def files(n):
    return [("files", (f"p{i}.png", png(product_photo()))) for i in range(n)]


def new_item(client, n=3, **form):
    res = client.post("/api/upload", files=files(n), data={"one_item": "true", **form})
    assert res.status_code == 200, res.text
    ids = [i["image_id"] for i in res.json()["images"]]
    item = client.get(f"/api/images/{ids[0]}/status").json()["item_id"]
    return item, ids


def item(client, item_id):
    return client.get(f"/api/items/{item_id}").json()


def cutouts(client, ids):
    return ["nobg" in client.get(f"/api/images/{i}/status").json()["versions"] for i in ids]


def run(library):
    while batch_work.process_next_photo(library):
        pass


def test_off_unless_turned_on(client, monkeypatch):
    monkeypatch.setenv("STUDIO_ITEMS", "0")
    assert_error(client.get("/api/items"), 404, "not_found")
    assert_error(client.post("/api/upload", files=files(1), data={"one_item": "true"}), 404, "not_found")
    assert client.post("/api/upload", files=files(1)).status_code == 200, "plain uploads as before"


def test_one_item_of_several_photos_all_cut_out(client, library):
    item_id, ids = new_item(client, 3, remove_bg="true")
    body = item(client, item_id)
    assert body["photo_ids"] == ids and body["title"] == "" and body["revision"] > 0
    assert body["last_used_at"] and body["expires_at"]
    run(library)
    assert cutouts(client, ids) == [True, True, True]
    # Every photo keeps its own URLs
    for i in ids:
        assert client.get(f"/api/images/{i}").status_code == 200
    assert [i["image_id"] for i in client.get("/api/images").json()["images"]] == ids
    assert [i["id"] for i in client.get("/api/items").json()["items"]] == [item_id]


def test_adding_to_an_item_and_plain_uploads(client, library):
    item_id, ids = new_item(client, 1, remove_bg="true")
    res = client.post("/api/upload", files=files(2), data={"item_id": item_id, "remove_bg": "true"})
    more = [i["image_id"] for i in res.json()["images"]]
    assert item(client, item_id)["photo_ids"] == ids + more
    run(library)
    assert cutouts(client, ids + more) == [True, True, True]
    client.post("/api/upload", files=files(1), data={"item_id": item_id})
    run(library)
    assert cutouts(client, item(client, item_id)["photo_ids"])[-1] is False, "without remove_bg it waits, idle"
    other = client.post("/api/upload", files=files(1)).json()["images"][0]["image_id"]
    assert client.get(f"/api/images/{other}/status").json()["item_id"] not in (None, item_id), "its own item"
    assert len(client.get("/api/items").json()["items"]) == 2
    assert_error(client.post("/api/upload", files=files(1), data={"item_id": "nope"}), 404, "not_found")


def test_reorder_and_make_main(client, library):
    item_id, ids = new_item(client, 3)
    rev = item(client, item_id)["revision"]
    assert_error(client.patch(f"/api/items/{item_id}", json={"base_revision": rev, "photo_ids": ids[:2]}),
                 422, "invalid_items")
    assert_error(client.patch(f"/api/items/{item_id}", json={"base_revision": rev, "photo_ids": ids + ids[:1]}),
                 422, "invalid_items")
    body = client.patch(f"/api/items/{item_id}", json={"base_revision": rev, "photo_ids": [ids[2], ids[0], ids[1]],
                                                       "title": " Laptop ", "category": "laptop"}).json()
    assert body["photo_ids"] == [ids[2], ids[0], ids[1]] and body["title"] == "Laptop" and body["category"] == "laptop"
    assert_error(client.patch(f"/api/items/{item_id}", json={"base_revision": rev, "title": "x"}), 409, "edit_conflict")
    run(library)
    assert cutouts(client, ids) == [False, False, True], "the new main photo is cut out, nothing else"


def test_the_sellers_own_order_is_kept_until_they_go_back_to_the_shot_lists(client):
    item_id, ids = new_item(client, 3)
    now = item(client, item_id)
    assert now["custom_order"] is False
    # Making a photo main also sends photo_ids: that alone isn't the seller arranging them
    now = client.patch(f"/api/items/{item_id}", json={"base_revision": now["revision"], "photo_ids": [ids[1], ids[0], ids[2]]}).json()
    assert now["custom_order"] is False
    # Dragging into an order: theirs stands, and is still theirs after another change
    now = client.patch(f"/api/items/{item_id}", json={"base_revision": now["revision"], "photo_ids": [ids[1], ids[2], ids[0]],
                                                      "custom_order": True}).json()
    assert now["custom_order"] is True and now["photo_ids"] == [ids[1], ids[2], ids[0]]
    now = client.patch(f"/api/items/{item_id}", json={"base_revision": now["revision"], "title": "Dell"}).json()
    assert now["custom_order"] is True and item(client, item_id)["custom_order"] is True
    # Twice is the same as once
    now = client.patch(f"/api/items/{item_id}", json={"base_revision": now["revision"], "custom_order": True}).json()
    assert now["custom_order"] is True
    # Back to the shot list's order: the photos stay where they are, the app orders them by shot again
    now = client.patch(f"/api/items/{item_id}", json={"base_revision": now["revision"], "custom_order": False}).json()
    assert now["custom_order"] is False and now["photo_ids"] == [ids[1], ids[2], ids[0]]
    assert_error(client.patch(f"/api/items/{item_id}", json={"base_revision": now["revision"], "custom_order": "maybe"}),
                 422, "invalid_request")


def test_an_arranged_item_deleted_leaves_nothing_behind(client, library):
    item_id, ids = new_item(client, 2)
    rev = item(client, item_id)["revision"]
    client.patch(f"/api/items/{item_id}", json={"base_revision": rev, "custom_order": True})
    assert library._one("SELECT COUNT(*) FROM arranged")[0] == 1
    with library._tx() as db:
        db.execute("DELETE FROM batches WHERE id = ?", (item_id,))
    assert library._one("SELECT COUNT(*) FROM arranged")[0] == 0


def test_the_listing_is_the_items(client):
    item_id, ids = new_item(client, 2)
    client.patch(f"/api/items/{item_id}/listing", json={"brand": "Lenovo"})
    assert client.get(f"/api/images/{ids[1]}/listing").json()["brand"] == "Lenovo"
    client.patch(f"/api/images/{ids[0]}/listing", json={"model": "X220"})
    listing = client.get(f"/api/items/{item_id}/listing").json()
    assert listing["brand"] == "Lenovo" and listing["model"] == "X220"


def test_shots(client):
    item_id, ids = new_item(client, 2, shot_id="laptop.front-screen-on")
    assert item(client, item_id)["shots"][ids[0]] == {"shot_id": "laptop.front-screen-on", "shot_index": None}
    body = client.patch(f"/api/items/{item_id}/photos/{ids[1]}", json={"shot_id": "laptop.flaw", "shot_index": 2}).json()
    assert body["shots"][ids[1]] == {"shot_id": "laptop.flaw", "shot_index": 2}
    assert client.get(f"/api/images/{ids[1]}/status").json()["shot_id"] == "laptop.flaw"
    for bad in ("Laptop.Flaw", "laptop", "x" * 40 + ".y", "laptop.flaw; DROP"):
        assert_error(client.patch(f"/api/items/{item_id}/photos/{ids[1]}", json={"shot_id": bad}), 422, "invalid_shot")
    body = client.patch(f"/api/items/{item_id}/photos/{ids[1]}", json={"shot_id": None}).json()
    assert ids[1] not in body["shots"]


def test_deleting_one_photo_can_be_undone_and_the_item_stays(client, library, monkeypatch):
    monkeypatch.setattr(library_module, "UNDO_DELETE_SECONDS", 8)
    item_id, ids = new_item(client, 3)
    res = client.delete(f"/api/items/{item_id}/photos/{ids[1]}")
    assert res.status_code == 200 and res.json()["undo_until"]
    assert res.json()["item"]["photo_ids"] == [ids[0], ids[2]]
    assert_error(client.get(f"/api/images/{ids[1]}"), 404, "not_found")
    assert [i["image_id"] for i in client.get("/api/images").json()["images"]] == [ids[0], ids[2]]
    assert client.post(f"/api/items/{item_id}/photos/{ids[1]}/restore").json()["photo_ids"] == ids
    # Through the old route too, and then for good
    client.delete(f"/api/images/{ids[1]}")
    library._db.execute("UPDATE deleting_photos SET until = until - 60")
    library.purge_deleted()
    assert item(client, item_id)["photo_ids"] == [ids[0], ids[2]]
    assert not list((library.root / item_id).glob(f"{ids[1]}*"))
    assert_error(client.post(f"/api/images/{ids[1]}/restore"), 410, "undo_expired")


def test_deleting_the_main_photo_cuts_out_the_next(client, library):
    item_id, ids = new_item(client, 2, remove_bg="true")
    run(library)
    client.delete(f"/api/items/{item_id}/photos/{ids[0]}")
    assert item(client, item_id)["photo_ids"] == [ids[1]]
    run(library)
    assert cutouts(client, ids[1:]) == [True]
    assert_error(client.delete(f"/api/items/{item_id}/photos/{ids[1]}"), 409, "last_photo")
    assert client.delete(f"/api/images/{ids[1]}").status_code == 200, "the old route deletes the item with it"
    assert client.get("/api/items").json()["items"] == []


def test_deleting_an_item_takes_all_its_photos_and_asks_about_collages(client, library, monkeypatch):
    monkeypatch.setattr(library_module, "UNDO_DELETE_SECONDS", 8)
    item_id, ids = new_item(client, 2)
    collage = client.post("/api/collages", json={"state": state(ids[1])}).json()["id"]
    assert_error(client.delete(f"/api/items/{item_id}"), 409, "used_in_collage")
    assert client.delete(f"/api/items/{item_id}", params={"collages": "keep"}).status_code == 200
    assert client.get("/api/items").json()["items"] == [] and client.get("/api/images").json()["images"] == []
    assert client.post(f"/api/items/{item_id}/restore").json()["photo_ids"] == ids
    client.delete(f"/api/items/{item_id}", params={"collages": "keep"})
    library._db.execute("UPDATE deleting SET until = until - 60")
    library.purge_deleted()
    assert not (library.root / item_id).exists()
    assert client.get(f"/api/collages/{collage}").status_code == 200, "the collage keeps its own copy"
    assert_error(client.get(f"/api/items/{item_id}"), 404, "not_found")


def test_an_item_is_kept_and_expires_as_one(client, library, monkeypatch):
    item_id, ids = new_item(client, 2)
    library._db.execute("UPDATE batches SET last_activity = last_activity - 86400 * 6 WHERE id = ?", (item_id,))
    before = client.get("/api/items").json()["items"][0]
    kept = client.post(f"/api/items/{item_id}/keep").json()
    assert kept["expires_at"] > before["expires_at"] and kept["last_used_at"] > before["last_used_at"]
    client.get(f"/api/images/{ids[1]}")  # opening any photo keeps the whole item too
    library._db.execute("UPDATE batches SET last_activity = last_activity - 86400 * 8 WHERE id = ?", (item_id,))
    library.cleanup_expired()
    assert client.get("/api/items").json()["items"] == []
    assert not (library.root / item_id).exists()


def test_list_answers_304_when_unchanged(client):
    new_item(client, 1)
    first = client.get("/api/items")
    assert client.get("/api/items", headers={"If-None-Match": first.headers["etag"]}).status_code == 304


def test_older_library_photos_become_one_photo_items_with_their_listings(tmp_path, monkeypatch):
    lib = Library(tmp_path)
    prepared = batch_work.prepare_upload(png(product_photo()))
    photo = lib.add_image("me", "a.png", 100, prepared)
    batch = lib.single_batch("me", photo)
    lib.close()
    db = sqlite3.connect(tmp_path / "library.db")
    db.executescript("ALTER TABLE batches DROP COLUMN title; ALTER TABLE batches DROP COLUMN category; ALTER TABLE batches DROP COLUMN no_wear; ALTER TABLE batches DROP COLUMN item_revision;"
                     " ALTER TABLE photos DROP COLUMN shot_id; ALTER TABLE photos DROP COLUMN shot_index; ALTER TABLE photos DROP COLUMN real_background;"
                     " DROP TABLE deleting_photos; PRAGMA user_version = 8;")
    db.execute("INSERT INTO listings VALUES (?, ?, 1, ?, 0)", (batch, photo, '{"brand": "Mug Co"}'))
    db.commit()
    db.close()
    for _ in range(2):  # the second time there is nothing left to do
        lib = Library(tmp_path)
        assert lib._one("PRAGMA user_version")[0] == library_module.SCHEMA_VERSION == 9
        assert lib._one("SELECT COUNT(*) FROM arranged")[0] == 0, "made on open, no schema change"
        assert [i["photo_ids"] for i in lib.single_items("me")] == [[photo]] and lib.single_items("me")[0]["id"] == batch
        assert lib.listing("me", image_id=photo)["brand"] == "Mug Co" == lib.listing("me", single=batch)["brand"]
        lib.close()


def test_main_photos_first_in_turns_so_a_big_item_never_holds_up_the_next(client, library):
    big, big_ids = new_item(client, 4, remove_bg="true")
    small, small_ids = new_item(client, 2, remove_bg="true")
    order = []
    while (job := library.claim()) is not None:
        order.append(job.photo_id)
        library._db.execute("UPDATE photos SET state = 'done' WHERE id = ?", (job.photo_id,))  # as if finished
    assert order[:2] == [big_ids[0], small_ids[0]], "both main photos first"
    assert sorted(order[2:]) == sorted(big_ids[1:] + small_ids[1:])
    assert order.index(small_ids[1]) < order.index(big_ids[3]), "then the rest in turns"


@pytest.fixture
def batch(client):
    return f"/api/batches/{client.post('/api/batches', json={}).json()['id']}"


def add(client, batch, key):
    res = client.post(f"{batch}/photos", files={"file": (f"{key}.png", png(product_photo()))}, data={"client_key": key})
    assert res.status_code == 201, res.text
    return res.json()["id"]


def group(client, batch, *items):
    res = client.put(f"{batch}/items", json={"grouping_revision": client.get(batch).json()["grouping_revision"],
                                             "items": [{"sku": sku, "photo_ids": ids} for sku, ids in items]})
    assert res.status_code == 200, res.text
    return [i["id"] for i in res.json()["items"]]


def test_move_a_whole_batch_to_my_items_keeping_its_groups(client, library, batch):
    a, b, c, d = (add(client, batch, k) for k in "abcd")
    run(library)
    mug, lamp = group(client, batch, ("MUG-1", [b, a]), ("LAMP", [c]))
    client.patch(f"{batch}/items/{mug}/listing", json={"brand": "Fiesta"})
    before = client.get(batch).json()["revision"]
    res = client.post(f"{batch}/move-to-items")
    assert res.status_code == 200, res.text
    moved = res.json()["items"]
    assert [(i["title"], i["photo_ids"]) for i in moved] == [("MUG-1", [b, a]), ("LAMP", [c]), ("", [d])]
    assert client.get(f"/api/items/{moved[0]['id']}/listing").json()["brand"] == "Fiesta"
    assert cutouts(client, [b, a, c, d]) == [True] * 4, "cutouts and files came along"
    for photo in (a, b, c, d):
        assert client.get(f"/api/images/{photo}").status_code == 200, "its file moved with it"
    tray = client.get(f"{batch}?since={before}").json()
    assert tray["photos"] == [] and tray["items"] == [] and set(tray["removed_ids"]) == {a, b, c, d}
    assert [i["id"] for i in client.get("/api/items").json()["items"]] == [i["id"] for i in moved]


def test_move_one_batch_item(client, library, batch):
    a, b, c = (add(client, batch, k) for k in "abc")
    mug, lamp = group(client, batch, ("MUG", [a, b]), ("LAMP", [c]))
    for wrong in ([], ["nope"], [mug, mug]):
        assert_error(client.post(f"{batch}/move-to-items", json={"item_ids": wrong}), 422, "invalid_items")
    moved = client.post(f"{batch}/move-to-items", json={"item_ids": [lamp]}).json()["items"]
    assert [i["photo_ids"] for i in moved] == [[c]]
    left = client.get(batch).json()
    assert [i["id"] for i in left["items"]] == [mug] and {p["id"] for p in left["photos"]} == {a, b}
    run(library)
    assert cutouts(client, [c]) == [True], "the running batch's photos still get cut out"
    assert {p["state"] for p in client.get(batch).json()["photos"]} == {"done"}


def test_a_paused_batchs_photos_wait_and_nothing_moves_while_one_is_cut_out(client, library, batch):
    a, b = add(client, batch, "a"), add(client, batch, "b")
    job = library.claim()
    assert job is not None and job.photo_id == a
    assert_error(client.post(f"{batch}/move-to-items"), 409, "photo_working")
    assert list((library.root / batch.rsplit("/", 1)[1]).glob(f"{a}*")), "no file moved"
    library._db.execute("UPDATE photos SET state = 'waiting' WHERE id = ?", (a,))
    client.post(f"{batch}/pause")
    moved = client.post(f"{batch}/move-to-items").json()["items"]
    assert len(moved) == 2
    run(library)
    assert cutouts(client, [a, b]) == [False, False]
    assert client.post(f"/api/images/{a}/cutout", json={}).status_code in (200, 202)
    run(library)
    assert cutouts(client, [a, b]) == [True, False]


def test_move_is_off_unless_items_are_on(client, batch, monkeypatch):
    add(client, batch, "a")
    monkeypatch.setenv("STUDIO_ITEMS", "0")
    assert_error(client.post(f"{batch}/move-to-items"), 404, "not_found")


def test_real_background_leaves_the_queue_and_clean_them_skips_it(client, library):
    item_id, ids = new_item(client, 3, remove_bg="true")
    assert item(client, item_id)["cutouts"] == {"done": 0, "queued": 3, "none": 0}
    body = client.patch(f"/api/items/{item_id}/photos/{ids[2]}", json={"real_background": True}).json()
    assert body["real_background"] == [ids[2]] and body["cutouts"] == {"done": 0, "queued": 2, "none": 0}
    run(library)
    assert cutouts(client, ids) == [True, True, False], "the others stay queued"
    assert item(client, item_id)["cutouts"] == {"done": 2, "queued": 0, "none": 0}
    # Photos added without remove_bg: "2 photos still have their real background · [Clean them]"
    client.post("/api/upload", files=files(2), data={"item_id": item_id})
    assert item(client, item_id)["cutouts"] == {"done": 2, "queued": 0, "none": 2}
    assert client.post(f"/api/items/{item_id}/clean").json()["cutouts"] == {"done": 2, "queued": 2, "none": 0}
    run(library)
    assert cutouts(client, item(client, item_id)["photo_ids"]) == [True, True, False, True, True]
    # Undo: it is cut out after all
    body = client.patch(f"/api/items/{item_id}/photos/{ids[2]}", json={"real_background": False}).json()
    assert body["real_background"] == [] and body["cutouts"]["queued"] == 1
    run(library)
    assert cutouts(client, ids) == [True, True, True]


def test_withdrawing_one_photo_keeps_the_rest_of_the_item_queued(client, library):
    item_id, ids = new_item(client, 3, remove_bg="true")
    client.delete(f"/api/images/{ids[0]}/cutout")
    run(library)
    assert cutouts(client, ids) == [False, True, True]


def test_a_shot_and_real_background_change_independently(client):
    item_id, ids = new_item(client, 2, shot_id="laptop.flaw", shot_index=1)
    client.patch(f"/api/items/{item_id}/photos/{ids[0]}", json={"real_background": True})
    assert item(client, item_id)["shots"][ids[0]] == {"shot_id": "laptop.flaw", "shot_index": 1}
    client.patch(f"/api/items/{item_id}/photos/{ids[0]}", json={"shot_id": "laptop.side"})
    assert item(client, item_id)["real_background"] == [ids[0]]


def test_real_background_patches_are_idempotent(client, library):
    item_id, ids = new_item(client, 2, remove_bg="true")
    for _ in range(2):
        body = client.patch(f"/api/items/{item_id}/photos/{ids[1]}", json={"real_background": True}).json()
        assert body["real_background"] == [ids[1]] and body["cutouts"] == {"done": 0, "queued": 1, "none": 0}
    for _ in range(2):
        body = client.patch(f"/api/items/{item_id}/photos/{ids[1]}", json={"real_background": False}).json()
        assert body["real_background"] == [] and body["cutouts"] == {"done": 0, "queued": 2, "none": 0}
    run(library)
    assert cutouts(client, ids) == [True, True]


def test_no_wear_and_real_background_on_upload(client, library):
    item_id, ids = new_item(client, 1, remove_bg="true")
    assert item(client, item_id)["no_wear"] is False
    revision = item(client, item_id)["revision"]
    assert client.patch(f"/api/items/{item_id}", json={"base_revision": revision, "no_wear": True}).json()["no_wear"]
    # A size shot (a coin beside the item) and a screenshot: one call, never cut out, even with remove_bg
    for field in ("real_background", "screenshot"):
        res = client.post("/api/upload", files=files(1), data={"item_id": item_id, "remove_bg": "true", field: "true"})
        assert res.status_code == 200
    body = item(client, item_id)
    kept = body["photo_ids"][1:]
    assert sorted(body["real_background"]) == sorted(kept) and body["cutouts"]["queued"] == 1
    run(library)
    assert cutouts(client, body["photo_ids"]) == [True, False, False]


def test_cutouts_finishing_never_make_a_sellers_edit_conflict(client, library):
    item_id, ids = new_item(client, 3, remove_bg="true")
    revision = item(client, item_id)["revision"]
    assert batch_work.process_next_photo(library)  # claim, stages, a finished cutout
    assert item(client, item_id)["revision"] == revision
    res = client.patch(f"/api/items/{item_id}", json={"base_revision": revision, "no_wear": True})
    assert res.status_code == 200 and res.json()["revision"] == revision + 1
    # A seller's change does conflict: a photo added elsewhere
    client.post("/api/upload", files=files(1), data={"item_id": item_id})
    stale = client.patch(f"/api/items/{item_id}", json={"base_revision": revision + 1, "photo_ids": ids})
    assert stale.status_code == 409
