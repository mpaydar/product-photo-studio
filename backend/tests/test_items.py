import io
import sqlite3
import zipfile

import pytest

from backend.services import library as library_module
from backend.services.batch_work import build_next_export, process_next_photo
from backend.services.library import Library

from .conftest import png, product_photo
from .test_safety import assert_error


@pytest.fixture
def batch(client):
    return f"/api/batches/{client.post('/api/batches', json={}).json()['id']}"


@pytest.fixture
def add(client, batch):
    def _add(key, **fields):
        res = client.post(f"{batch}/photos", files={"file": (f"{key}.png", png(product_photo()))},
                          data={"client_key": key, **fields})
        assert res.status_code == 201, res.text
        return res.json()["id"]
    return _add


def put(client, batch, revision, *items):
    return client.put(f"{batch}/items", json={"grouping_revision": revision, "items": [
        {"sku": sku, "photo_ids": photos, **extra} for sku, photos, *rest in items for extra in (rest or [{}])]})


def names(client, library, batch):
    while process_next_photo(library):
        pass
    export = client.post(f"{batch}/exports", json={"marketplaces": ["ebay"], "format": "jpg"}).json()
    while build_next_export(library):
        pass
    url = f"{batch}/exports/{export['id']}/download"
    return zipfile.ZipFile(io.BytesIO(client.get(url).content)).namelist()


def test_zip_uses_skus_and_the_chosen_order(client, library, batch, add):
    a, b, c, d, e, f = (add(k) for k in "abcdef")
    res = put(client, batch, 0, ("MUG/014", [c, a]), (None, [b]), ("mug/014", [e]), ("  ", [f]))
    assert res.status_code == 200
    body = res.json()
    assert [(i["sku"], i["photo_ids"]) for i in body["items"]] == [("MUG/014", [c, a]), (None, [b]), ("mug/014", [e]), (None, [f])]
    assert [p["id"] for p in body["photos"]] == [c, a, b, e, f, d], "ungrouped photos come last"
    day = body["created_at"][:4]
    got = names(client, library, batch)
    assert got[:2] == ["MUG-014_01.jpg", "MUG-014_02.jpg"] and got[3] == "mug-014_03.jpg" and got[5] == "d.jpg"
    assert got[2].startswith(day) and got[2].endswith("-002_01.jpg") and got[4].endswith("-004_01.jpg")


def test_numbers_keep_their_gap_when_a_photo_is_left_out(client, library, batch, add):
    a, b, c = (add(k) for k in "abc")
    put(client, batch, 0, ("S", [a, b, c]))
    client.put(f"{batch}/photos/{b}/edit", json={"state": {"version": 1, "unknown": 1}, "base_revision": 0})
    assert names(client, library, batch) == ["S_01.jpg", "S_03.jpg"]


def test_items_are_kept_split_merged_and_polled(client, batch, add):
    a, b, c = (add(k) for k in "abc")
    first = put(client, batch, 0, ("ONE", [a, b, c])).json()
    item = first["items"][0]["id"]
    split = put(client, batch, 1, ("ONE", [a, b], {"id": item}), ("TWO", [c])).json()
    assert split["grouping_revision"] == 2 and split["items"][0]["id"] == item != split["items"][1]["id"]
    changed = client.get(f"{batch}?since={first['revision']}").json()
    assert [p["id"] for p in changed["photos"]] == [c], "only the moved photo is sent again"
    assert changed["items"] == split["items"]
    late = add("late")
    assert client.get(batch).json()["grouping_revision"] == 2, "uploads never cause a conflict"
    merged = put(client, batch, 2, ("ONE", [a, b, c, late], {"id": item})).json()
    assert len(merged["items"]) == 1 and {p["item_id"] for p in merged["photos"]} == {item}


def test_wrong_groupings_are_refused(client, batch, add):
    a, b = add("a"), add("b")
    item = put(client, batch, 0, ("S", [a])).json()["items"][0]["id"]
    assert_error(put(client, batch, 0, ("T", [a])), 409, "grouping_conflict")
    for items in ([("S", [a, a])], [("S", [a]), ("T", [a])], [("S", ["nope"])], [("S", [a], {"id": "nope"})],
                  [("S", [a], {"id": item}), ("T", [b], {"id": item})]):
        assert_error(put(client, batch, 1, *items), 422, "invalid_items")
    assert put(client, batch, 1, ("x" * 51, [a])).status_code == 422
    assert [i["sku"] for i in client.get(batch).json()["items"]] == ["S"]


def test_removed_photos_leave_their_item(client, batch, add):
    a, b = add("a"), add("b")
    put(client, batch, 0, ("S", [a]), ("T", [b]))
    client.delete(f"{batch}/photos/{a}")
    assert [i["sku"] for i in client.get(batch).json()["items"]] == ["T"]
    # A tab that has not noticed yet can still save
    assert put(client, batch, 1, ("S", [a]), ("T", [b])).json()["items"][0]["photo_ids"] == [b]


def test_replacement_takes_over_the_place(client, library, batch, add, monkeypatch):
    a, b, c = (add(k) for k in "abc")
    put(client, batch, 0, ("S", [a, b, c]))
    monkeypatch.setattr(library_module, "MAX_PHOTOS", 3)
    new = add("better", replaces=b)
    body = client.get(batch).json()
    assert [p["id"] for p in body["photos"]] == [a, new, c] == body["items"][0]["photo_ids"]
    res = client.post(f"{batch}/photos", files={"file": ("x.png", png(product_photo()))},
                      data={"client_key": "better", "replaces": b})
    assert res.status_code == 200 and res.json()["id"] == new, "sending it again changes nothing"
    res = client.post(f"{batch}/photos", files={"file": ("x.png", png(product_photo()))},
                      data={"client_key": "z", "replaces": b})
    assert_error(res, 404, "not_found")
    assert not list(library.root.glob(f"*/{b}*")) and len(names(client, library, batch)) == 3


def test_older_database_is_upgraded_with_its_photos(client, library, batch, add):
    a = add("a")
    library.close()
    db = sqlite3.connect(library.root / "library.db")
    db.executescript("ALTER TABLE batches DROP COLUMN grouping_revision; ALTER TABLE photos DROP COLUMN item_id;"
                     "ALTER TABLE photos DROP COLUMN needs_review; ALTER TABLE photos DROP COLUMN doubt;"
                     "ALTER TABLE photos DROP COLUMN started;"
                     "ALTER TABLE photos DROP COLUMN stage; ALTER TABLE photos DROP COLUMN stage_started;"
                     "ALTER TABLE photos DROP COLUMN guess; DROP TABLE listings;"
                     "DROP TABLE items; ALTER TABLE revisions DROP COLUMN edge_check;"
                     "ALTER TABLE batches DROP COLUMN title; ALTER TABLE batches DROP COLUMN category;"
                     "ALTER TABLE batches DROP COLUMN no_wear; ALTER TABLE batches DROP COLUMN item_revision;"
                     "ALTER TABLE photos DROP COLUMN shot_id; ALTER TABLE photos DROP COLUMN shot_index;"
                     "ALTER TABLE photos DROP COLUMN real_background; ALTER TABLE photos DROP COLUMN item_check; PRAGMA user_version = 1;")
    db.close()
    for _ in range(2):  # the second time there is nothing left to do
        upgraded = Library(library.root)
        body = upgraded.batch_with_photos("local", batch.rsplit("/", 1)[1])
        assert [p["id"] for p in body["photos"]] == [a] and body["items"] == []
        upgraded.close()
