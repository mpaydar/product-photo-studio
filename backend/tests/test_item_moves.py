"""Moving photos between items ("folders" in the app): POST /api/items/{id}/photos, POST /api/items (a new item of
them) and POST /api/items/{id}/photos/back (Undo). Files move with the photo; a crash never loses one."""
import os

import pytest

from backend.services import collages as collages_module
from backend.services import library as library_module
from backend.services.library import Library

from .test_collages import draw, state
from .test_safety import assert_error
from .test_studio_items import cutouts, files, item, items_on, new_item, run  # noqa: F401 (items_on: autouse)


def names(library, item_id, photo_id):
    return sorted(p.name for p in (library.root / item_id).glob(f"{photo_id}*"))


def move(client, target, photo_ids, revision=None):
    revision = item(client, target)["revision"] if revision is None else revision
    return client.post(f"/api/items/{target}/photos", json={"photo_ids": photo_ids, "base_revision": revision})


def back(client, target, moved, revision=None):
    revision = item(client, target)["revision"] if revision is None else revision
    return client.post(f"/api/items/{target}/photos/back", json={"from": moved, "base_revision": revision})


def shoot(client, item_id, photo_id, shot_id, shot_index=None):
    client.patch(f"/api/items/{item_id}/photos/{photo_id}", json={"shot_id": shot_id, "shot_index": shot_index})


def snapshot(library):
    """Everything a refused move must leave as it was: rows and files."""
    rows = [tuple(r) for r in library._all("SELECT id, batch_id, position, shot_id, shot_index, state FROM photos"
                                           " ORDER BY id")]
    items = [tuple(r) for r in library._all("SELECT id, item_revision FROM batches ORDER BY id")]
    found = sorted(str(p.relative_to(library.root)) for p in library.root.rglob("*") if p.is_file()
                   and not p.name.startswith("library.db"))
    return rows, items, found


def test_move_two_photos_to_the_end_of_another_item(client, library):
    a, a_ids = new_item(client, 4, remove_bg="true")
    b, b_ids = new_item(client, 2)
    run(library)
    shoot(client, a, a_ids[1], "laptop.flaw", 2)
    shoot(client, a, a_ids[2], "laptop.side")
    before = {p: names(library, a, p) for p in a_ids[1:3]}
    assert all(any(n.endswith("-thumb.webp") for n in v) and len(v) >= 4 for v in before.values()), before
    res = move(client, b, [a_ids[2], a_ids[1]])
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["item"]["photo_ids"] == [*b_ids, a_ids[2], a_ids[1]] and body["item"]["shots"] == {}
    assert item(client, a)["photo_ids"] == [a_ids[0], a_ids[3]]
    [came] = body["from"]
    assert came["item_id"] == a and came["item_revision"] == item(client, a)["revision"] and came["emptied"] is False
    assert came["photos"] == [{"id": a_ids[2], "position": 2, "shot_id": "laptop.side", "shot_index": None},
                              {"id": a_ids[1], "position": 1, "shot_id": "laptop.flaw", "shot_index": 2}]
    for photo in a_ids[1:3]:
        assert names(library, a, photo) == [], "the old folder no longer has them"
        assert names(library, b, photo) == before[photo], "every file came along"
        assert client.get(f"/api/images/{photo}/status").json()["item_id"] == b
        for params in ({}, {"version": "nobg"}, {"size": "thumb"}, {"version": "nobg", "size": "thumb"}):
            assert client.get(f"/api/images/{photo}", params=params).status_code == 200, params
    assert cutouts(client, a_ids) == [True] * 4
    assert library._one("SELECT COUNT(*) n FROM file_moves")["n"] == 0


def test_a_new_item_from_photos_of_two_items(client, library):
    a, a_ids = new_item(client, 2)
    b, b_ids = new_item(client, 2)
    res = client.post("/api/items", json={"title": " Desk lamp ", "photo_ids": [b_ids[0], a_ids[1]]})
    assert res.status_code == 201, res.text
    new = res.json()["item"]
    assert new["title"] == "Desk lamp" and new["photo_ids"] == [b_ids[0], a_ids[1]]
    assert [f["item_id"] for f in res.json()["from"]] == [b, a]
    assert [i["id"] for i in client.get("/api/items").json()["items"]] == [a, b, new["id"]]
    assert names(library, new["id"], a_ids[1]) and not names(library, a, a_ids[1])
    run(library)
    assert cutouts(client, [b_ids[0], a_ids[1]]) == [True, False], "its first photo is the main one, cut out"
    assert cutouts(client, [b_ids[1]]) == [True], "B's main photo left: the next one is main and cut out"
    assert cutouts(client, [a_ids[0]]) == [False], "A's main photo stayed"
    assert_error(client.post("/api/items", json={"photo_ids": []}), 422, "invalid_request")


def test_moving_every_photo_deletes_the_item_with_undo(client, library, monkeypatch):
    monkeypatch.setattr(library_module, "UNDO_DELETE_SECONDS", 8)
    a, a_ids = new_item(client, 2)
    b, _ = new_item(client, 1)
    res = move(client, b, a_ids)
    assert res.status_code == 200 and res.json()["from"][0]["emptied"] is True
    assert [i["id"] for i in client.get("/api/items").json()["items"]] == [b]
    assert_error(client.get(f"/api/items/{a}"), 404, "not_found")
    assert (library.root / a).is_dir(), "deleted with undo, not yet for good"
    assert client.post(f"/api/items/{a}/restore").status_code == 200, "restorable as DELETE /api/items/{id}"
    assert item(client, a)["photo_ids"] == []


def test_moving_the_main_photo_makes_the_next_one_main_and_cuts_it_out(client, library):
    a, a_ids = new_item(client, 3)
    b, _ = new_item(client, 1)
    assert move(client, b, [a_ids[0]]).status_code == 200
    assert item(client, a)["photo_ids"] == a_ids[1:] and item(client, a)["cutouts"]["queued"] == 1
    run(library)
    assert cutouts(client, a_ids) == [False, True, False]


def test_a_stale_revision_changes_nothing(client, library):
    a, a_ids = new_item(client, 2)
    b, _ = new_item(client, 1)
    revision = item(client, b)["revision"]
    client.patch(f"/api/items/{b}", json={"base_revision": revision, "title": "elsewhere"})
    before = snapshot(library)
    assert_error(move(client, b, [a_ids[1]], revision), 409, "edit_conflict")
    assert snapshot(library) == before


def in_folder(library, folder, photo_id):
    return sorted(p.name for p in (library.root / folder).iterdir() if p.name.startswith(photo_id))


def test_busy_photos_are_not_moved(client, library):
    a, a_ids = new_item(client, 2, remove_bg="true")  # both queued for their cutout
    b, _ = new_item(client, 1)
    library._db.execute("UPDATE photos SET state = 'working' WHERE id = ?", (a_ids[1],))  # claimed by the worker
    before = snapshot(library)
    assert_error(move(client, b, [a_ids[1]]), 409, "busy")
    assert snapshot(library) == before
    library._db.execute("UPDATE photos SET state = 'waiting' WHERE id = ?", (a_ids[1],))
    run(library)
    library._db.execute("INSERT INTO text_reads (photo_id, source, state, updated) VALUES (?, 'x', 'working', 0)",
                        (a_ids[1],))
    before = snapshot(library)
    assert_error(move(client, b, [a_ids[1]]), 409, "busy")
    assert_error(client.post("/api/items", json={"photo_ids": [a_ids[0], a_ids[1]]}), 409, "busy")
    assert snapshot(library) == before
    library._db.execute("DELETE FROM text_reads")
    token = library.hold(a_ids[1])  # an edit (enhance, inpaint, a tap) running on it
    assert_error(move(client, b, [a_ids[1]]), 409, "busy")
    library.release_hold(token)
    assert move(client, b, [a_ids[1]]).status_code == 200


def test_a_file_in_the_way_refuses_the_whole_move(client, library):
    a, a_ids = new_item(client, 3)
    b, _ = new_item(client, 1)
    (library.root / b / f"{a_ids[2]}-thumb.webp").write_bytes(b"someone else's")
    before = snapshot(library)
    assert_error(move(client, b, [a_ids[1], a_ids[2]]), 409, "conflict")
    assert snapshot(library) == before, "nothing renamed, nothing recorded"
    assert library._one("SELECT COUNT(*) n FROM file_moves")["n"] == 0


def test_undo_puts_everything_back(client, library, monkeypatch):
    monkeypatch.setattr(library_module, "UNDO_DELETE_SECONDS", 8)
    a, a_ids = new_item(client, 3)
    c, c_ids = new_item(client, 1)
    b, b_ids = new_item(client, 1)
    shoot(client, a, a_ids[0], "laptop.front-screen-on")
    shoot(client, a, a_ids[2], "laptop.flaw", 3)
    files_before = {p: names(library, a, p) for p in a_ids}
    moved = move(client, b, [a_ids[2], c_ids[0], a_ids[0]]).json()
    assert [f["emptied"] for f in moved["from"]] == [False, True]
    res = back(client, b, moved["from"], moved["item"]["revision"])
    assert res.status_code == 200, res.text
    assert res.json()["item"]["photo_ids"] == b_ids
    body = item(client, a)
    assert body["photo_ids"] == a_ids
    assert body["shots"] == {a_ids[0]: {"shot_id": "laptop.front-screen-on", "shot_index": None},
                             a_ids[2]: {"shot_id": "laptop.flaw", "shot_index": 3}}
    assert {p: names(library, a, p) for p in a_ids} == files_before
    assert item(client, c)["photo_ids"] == c_ids, "the emptied item is back"
    assert [i["id"] for i in client.get("/api/items").json()["items"]] == [a, c, b]
    run(library)  # A's main photo changed twice: it was cut out meanwhile (a queued photo can't move)
    # Undo of a new item deletes it, with undo
    made = client.post("/api/items", json={"photo_ids": [a_ids[1]]}).json()
    res = back(client, made["item"]["id"], made["from"])
    assert res.status_code == 200 and res.json()["item"] is None
    assert item(client, a)["photo_ids"] == a_ids
    assert made["item"]["id"] not in [i["id"] for i in client.get("/api/items").json()["items"]]


def test_undo_is_refused_once_an_item_changed(client, library):
    a, a_ids = new_item(client, 3)
    b, _ = new_item(client, 1)
    moved = move(client, b, [a_ids[1]]).json()
    client.patch(f"/api/items/{b}", json={"base_revision": moved["item"]["revision"], "title": "changed"})
    before = snapshot(library)
    assert_error(back(client, b, moved["from"], moved["item"]["revision"]), 409, "edit_conflict")
    assert snapshot(library) == before
    # The source changed: refused too, even with the target's current revision
    moved = move(client, b, [a_ids[2]]).json()
    client.patch(f"/api/items/{a}", json={"base_revision": item(client, a)["revision"], "title": "x"})
    assert_error(back(client, b, moved["from"]), 409, "edit_conflict")
    # Moved on again: refused
    moved = move(client, b, [a_ids[0]]).json()
    elsewhere, _ = new_item(client, 1)
    move(client, elsewhere, [a_ids[0]])
    assert_error(back(client, b, moved["from"]), 409, "undo_unavailable")


def test_a_failed_rename_puts_back_what_moved(client, library, monkeypatch):
    a, a_ids = new_item(client, 2, remove_bg="true")
    b, _ = new_item(client, 1)
    run(library)
    before = snapshot(library)
    real, calls = os.rename, []

    def failing(src, dst):
        calls.append(src)
        if len(calls) == 3:
            raise OSError("disk trouble")
        real(src, dst)
    monkeypatch.setattr(library_module.os, "rename", failing)
    with pytest.raises(OSError):  # a 500 to the app; the test client raises it
        move(client, b, [a_ids[1]])
    monkeypatch.setattr(library_module.os, "rename", real)
    assert snapshot(library) == before
    assert library._one("SELECT COUNT(*) n FROM file_moves")["n"] == 0


def test_a_crash_halfway_is_undone_on_start(client, library, monkeypatch):
    a, a_ids = new_item(client, 3, remove_bg="true")
    b, _ = new_item(client, 1)
    run(library)
    before = snapshot(library)
    real, calls = os.rename, []

    class Crash(BaseException):
        pass

    def crashing(src, dst):
        calls.append(src)
        if len(calls) == 5:
            raise Crash()
        real(src, dst)
    monkeypatch.setattr(library_module.os, "rename", crashing)
    monkeypatch.setattr(library, "_put_back", lambda done: None)  # the process died: nothing runs after the crash
    with pytest.raises(Crash):
        library.move_photos("local", b, [a_ids[1], a_ids[2]], item(client, b)["revision"])
    monkeypatch.setattr(library_module.os, "rename", real)
    assert library._one("SELECT COUNT(*) n FROM file_moves")["n"] > 4, "the journal was left"
    assert snapshot(library) != before, "half the files are in the other folder"
    library.close()
    reopened = Library(library.root)
    try:
        assert snapshot(reopened) == before, "every file is back and the records never changed"
        assert reopened._one("SELECT COUNT(*) n FROM file_moves")["n"] == 0
    finally:
        reopened.close()


def test_another_owners_items_and_photos_are_not_found(client, library):
    from backend.app import app
    from backend.routers.common import current_owner

    mine, my_ids = new_item(client, 2)
    app.dependency_overrides[current_owner] = lambda: "someone-else"
    try:
        theirs, their_ids = new_item(client, 2)
    finally:
        app.dependency_overrides.clear()
    before = snapshot(library)
    assert_error(move(client, mine, [their_ids[0]]), 404, "not_found")
    assert_error(client.post(f"/api/items/{theirs}/photos", json={"photo_ids": [my_ids[0]], "base_revision": 1}),
                 404, "not_found")
    assert_error(client.post("/api/items", json={"photo_ids": [their_ids[0]]}), 404, "not_found")
    assert_error(move(client, mine, ["nope"]), 404, "not_found")
    assert snapshot(library) == before


def test_a_collage_keeps_drawing_a_photo_that_moved(client, library):
    a, a_ids = new_item(client, 2)
    b, _ = new_item(client, 1)
    collage = client.post("/api/collages", json={"state": state(a_ids[1])}).json()["id"]
    store = collages_module.get_collages()
    drawn = draw(store, collage).tobytes()
    assert move(client, b, [a_ids[1]]).status_code == 200
    assert draw(store, collage).tobytes() == drawn
    assert client.get(f"/api/collages/{collage}/files/{a_ids[1]}/0").status_code == 200
    assert client.get(f"/api/collages/{collage}").json()["layers"]["l0"]["photo_exists"] is True


def test_listings_stay_with_their_item(client):
    a, a_ids = new_item(client, 2)
    b, _ = new_item(client, 1)
    client.patch(f"/api/items/{a}/listing", json={"brand": "Lenovo"})
    move(client, b, [a_ids[1]])
    assert client.get(f"/api/items/{a}/listing").json()["brand"] == "Lenovo"
    assert client.get(f"/api/items/{b}/listing").json()["brand"] != "Lenovo"


def test_a_queued_photo_moves_with_its_place_in_the_queue(client, library):
    a, a_ids = new_item(client, 2, remove_bg="true")  # both queued, neither claimed
    b, b_ids = new_item(client, 1)
    run(library)  # b's own photo done; a's run too, so queue a's again for this test
    library._db.execute("DELETE FROM revisions WHERE photo_id = ? AND name = 'nobg'", (a_ids[1],))
    library._db.execute("UPDATE photos SET state = 'waiting' WHERE id = ?", (a_ids[1],))
    library._db.execute("UPDATE batches SET mode = 'active' WHERE id = ?", (a,))
    assert move(client, b, [a_ids[1]]).status_code == 200
    assert library._one("SELECT state FROM photos WHERE id = ?", a_ids[1])["state"] == "waiting", "still queued"
    run(library)
    assert cutouts(client, [a_ids[1]]) == [True], "the cutout ran after the move"
    assert len(in_folder(library, b, a_ids[1])) > 1, "the original and its new cutout, in the new folder"
    assert in_folder(library, a, a_ids[1]) == [], "nothing left behind in the old folder"
    assert item(client, b)["cutouts"]["queued"] == 0
    assert library._one("SELECT mode FROM batches WHERE id = ?", a)["mode"] == "manual", "a: nothing queued left"


def test_queued_move_then_undo_the_cutout_lands_back_home(client, library):
    a, a_ids = new_item(client, 2, remove_bg="true")
    b, _ = new_item(client, 1)
    run(library)
    library._db.execute("DELETE FROM revisions WHERE photo_id = ? AND name = 'nobg'", (a_ids[1],))
    library._db.execute("UPDATE photos SET state = 'waiting' WHERE id = ?", (a_ids[1],))
    library._db.execute("UPDATE batches SET mode = 'active' WHERE id = ?", (a,))
    moved = move(client, b, [a_ids[1]]).json()
    assert back(client, b, moved["from"], moved["item"]["revision"]).status_code == 200
    assert library._one("SELECT state, batch_id FROM photos WHERE id = ?", a_ids[1])["state"] == "waiting"
    run(library)
    assert cutouts(client, [a_ids[1]]) == [True]
    assert in_folder(library, b, a_ids[1]) == [] and in_folder(library, a, a_ids[1])


def test_an_edit_holds_its_photo_before_looking_up_the_path(client, library, monkeypatch):
    """A move between an edit's path lookup and its work would send the work to a folder the files have left."""
    a, a_ids = new_item(client, 2)
    b, _ = new_item(client, 1)
    run(library)
    owner = library._one("SELECT owner FROM batches WHERE id = ?", a)["owner"]
    real, tried = library.image_path, []

    def lookup_then_a_move(*args, **kwargs):
        path = real(*args, **kwargs)
        rev = library._one("SELECT item_revision r FROM batches WHERE id = ?", b)["r"]
        try:
            library.move_photos(owner, b, [a_ids[1]], rev)
            tried.append("moved")
        except Exception as exc:  # noqa: BLE001
            tried.append(getattr(exc, "code", repr(exc)))
        return path

    monkeypatch.setattr(library, "image_path", lookup_then_a_move)
    res = client.post("/api/crop", json={"image_id": a_ids[1], "x": 0, "y": 0, "width": 10, "height": 10})
    assert tried == ["busy"], tried
    assert res.status_code == 200, res.text
    monkeypatch.setattr(library, "image_path", real)
    assert move(client, b, [a_ids[1]]).status_code == 200, "free again once the edit is saved"
