"""The first-photo question ("Is this the item?"): its answer per photo and the app's event log."""
import re
import sqlite3

import pytest

from backend.services import library as library_module

from .conftest import png, product_photo
from .test_replace import _cut_out_photo, _replace
from .test_safety import assert_error


def copies(root):
    """The databases kept before upgrades, oldest first."""
    return sorted(p for p in root.iterdir() if "before" in p.name)


def status(client, image):
    return client.get(f"/api/images/{image}/status").json()["item_check"]


def answer(client, image, value):
    return client.put(f"/api/images/{image}/item-check", json={"answer": value})


def test_a_new_photo_asks_until_answered(client, upload):
    image = upload(png(product_photo()))
    assert status(client, image) == "pending"
    assert client.get("/api/images").json()["images"][0]["item_check"] == "pending"
    for value in ("yes", "no_tapped", "skipped"):
        res = answer(client, image, value)
        assert res.status_code == 200 and res.json() == {"item_check": value}
        assert status(client, image) == value
    assert answer(client, image, "pending").status_code == 422, "only the app's answers"


def test_an_implied_yes_never_replaces_an_explicit_answer(client, upload):
    image = upload(png(product_photo()))
    assert answer(client, image, "implied").json() == {"item_check": "implied"}
    assert answer(client, image, "yes").json() == {"item_check": "yes"}, "the button after Save: explicit"
    assert answer(client, image, "implied").json() == {"item_check": "yes"}
    answer(client, image, "no_tapped")
    assert answer(client, image, "implied").json() == {"item_check": "no_tapped"}
    assert status(client, image) == "no_tapped"
    assert answer(client, image, "legacy").status_code == 422


def test_a_retake_asks_again_and_its_undo_brings_the_answer_back(client, upload):
    image = upload(png(product_photo()))
    answer(client, image, "yes")
    res = client.post(f"/api/images/{image}/replace", files={"file": ("new.png", png(product_photo((320, 240))))},
                      data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    assert status(client, image) == "pending"
    undo = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": res.json()["edit"]["revision"]})
    assert undo.status_code == 200, undo.text
    assert status(client, image) == "yes"


def test_only_the_owners_own(client, upload):
    from backend.app import app
    from backend.routers import common

    image = upload(png(product_photo()))
    app.dependency_overrides[common.current_owner] = lambda: "someone-else"
    try:
        assert_error(answer(client, image, "yes"), 404, "not_found")
        assert_error(client.post(f"/api/images/{image}/item-check/events", json={"event": "yes"}), 404, "not_found")
    finally:
        app.dependency_overrides.clear()
    assert status(client, image) == "pending"


def test_events_are_kept_without_photo_data(client, upload, library):
    image = upload(png(product_photo()))
    for body in ({"event": "yes", "seconds": 2.5}, {"event": "no"}, {"event": "save_unanswered"},
                 {"event": "fix_after_yes", "seconds": 40}, {"event": "variant_fired", "reason": "low_confidence"}):
        res = client.post(f"/api/images/{image}/item-check/events", json=body)
        assert res.status_code == 204, res.text
    rows = library._all("SELECT * FROM item_check_events ORDER BY rowid")
    assert [(r["image_id"], r["event"], r["reason"], r["seconds"]) for r in rows] == [
        (image, "yes", None, 2.5), (image, "no", None, None), (image, "save_unanswered", None, None),
        (image, "fix_after_yes", None, 40), (image, "variant_fired", "low_confidence", None)]
    assert set(rows[0].keys()) == {"owner", "image_id", "event", "reason", "seconds", "at"}


def test_events_are_checked_and_kept_small(client, upload, library, monkeypatch):
    image = upload(png(product_photo()))
    url = f"/api/images/{image}/item-check/events"
    for body in ({"event": "other"}, {"event": "yes", "seconds": -1}, {"event": "yes", "seconds": 10**6},
                 {"event": "variant_fired", "reason": "x" * 41}, {"event": "variant_fired", "reason": "Not A Code"}):
        assert client.post(url, json=body).status_code == 422, body
    assert_error(client.post(url, json={"event": "variant_fired"}), 422, "invalid_event")
    assert_error(client.post(url, json={"event": "yes", "reason": "why"}), 422, "invalid_event")
    monkeypatch.setattr(library_module, "EVENTS_KEPT", 3)
    for _ in range(5):
        client.post(url, json={"event": "no"})
    assert library._one("SELECT COUNT(*) n FROM item_check_events")["n"] == 3, "only the newest are kept"


def test_photos_from_before_the_question_never_ask(client, upload, library):
    image = upload(png(product_photo()))
    (library.root / "library.db").chmod(0o600)
    library._db.executescript("DROP TABLE item_check_events; ALTER TABLE photos DROP COLUMN item_check;"
                              " PRAGMA user_version = 9;")
    library.close()
    lib = library_module.Library(library.root)
    try:
        assert lib._one("PRAGMA user_version")[0] == library_module.SCHEMA_VERSION == 10
        assert lib._one("SELECT item_check FROM photos WHERE id = ?", image)["item_check"] == "legacy"
        assert lib._one("SELECT COUNT(*) n FROM item_check_events")["n"] == 0
    finally:
        lib.close()
    [copy] = copies(library.root)
    assert re.fullmatch(r"library\.db\.before-v9-\d{8}T\d{6}Z", copy.name)
    kept = sqlite3.connect(copy)
    try:
        assert kept.execute("PRAGMA user_version").fetchone()[0] == 9, "the old database, for a rollback"
        assert kept.execute("SELECT COUNT(*) FROM photos").fetchone()[0] == 1
    finally:
        kept.close()
    assert copy.stat().st_mode & 0o777 == 0o600, "as private as library.db"


def test_rolled_back_to_schema_9_and_upgraded_again(client, upload, library):
    """A rollback only sets user_version back (the column and table stay, unused); the next upgrade still works."""
    image = upload(png(product_photo()))
    answer(client, image, "yes")
    library._db.execute("PRAGMA user_version = 9")
    library.close()
    lib = library_module.Library(library.root)
    try:
        assert lib._one("PRAGMA user_version")[0] == 10
        assert lib._one("SELECT item_check FROM photos WHERE id = ?", image)["item_check"] == "legacy"
    finally:
        lib.close()


def test_an_answer_about_an_earlier_cutout_is_refused_after_a_retake(client, upload, library):
    from backend.services import batch_work

    image = upload(png(product_photo()))
    client.post(f"/api/images/{image}/cutout")
    assert batch_work.process_next_photo(library)
    first = client.get(f"/api/images/{image}/status").json()["version_revisions"]["nobg"]
    edit = {"version": 1, "source": {"removeBackground": True, "cutoutRevision": first}}
    assert client.put(f"/api/images/{image}/edit", json={"state": edit, "base_revision": 0}).status_code == 200
    url = f"/api/images/{image}/item-check"
    assert client.put(url, json={"answer": "yes", "cutout_revision": first}).json() == {"item_check": "yes"}
    res = client.post(f"/api/images/{image}/replace", files={"file": ("new.png", png(product_photo((320, 240))))},
                      data={"base_revision": "1"})
    assert res.status_code == 200, res.text
    assert status(client, image) == "pending", "a retake asks again, on the server"
    # The answer sent before the retake arrives after it: not recorded for the new picture
    stale = client.put(url, json={"answer": "no_tapped", "cutout_revision": first})
    assert_error(stale, 409, "cutout_changed")
    assert stale.json()["error"]["cutout_revision"] is None, "no cutout of the new picture yet"
    assert status(client, image) == "pending"
    assert batch_work.process_next_photo(library)  # the new picture's cutout, queued by the retake
    current = client.get(f"/api/images/{image}/status").json()["version_revisions"]["nobg"]
    assert client.put(url, json={"answer": "yes", "cutout_revision": current}).json() == {"item_check": "yes"}
    assert answer(client, image, "skipped").json() == {"item_check": "skipped"}, "without it: as before"


def test_an_answer_about_an_older_cutout_of_the_same_picture_counts(client, upload, library):
    """A tap, the edge brush or a new cutout doesn't change what the photo shows: only a retake does."""
    image, first = _cut_out_photo(client, upload, library)
    cutout = library.image_path("local", image, "nobg").read_bytes()
    tapped = library.save_revision("local", image, "nobg", cutout, source="tap", based_on=first)
    url = f"/api/images/{image}/item-check"
    for revision in (first, tapped):
        res = client.put(url, json={"answer": "no_tapped", "cutout_revision": revision})
        assert res.status_code == 200, res.text
    # Also when that cutout itself is no longer kept
    library.drop_cutout("local", image, tapped)
    library._db.execute("DELETE FROM revisions WHERE photo_id = ? AND number = ?", (image, first))
    assert client.put(url, json={"answer": "yes", "cutout_revision": first}).status_code == 200


def test_a_revision_that_is_no_cutout_of_the_photo_is_refused(client, upload, library):
    image, first = _cut_out_photo(client, upload, library)
    other = library.save_revision("local", image, "inpainted", png(product_photo()))
    for revision in (0, other, other + 1):
        res = client.put(f"/api/images/{image}/item-check", json={"answer": "yes", "cutout_revision": revision})
        assert_error(res, 409, "cutout_changed")
        assert res.json()["error"]["cutout_revision"] == first
    assert status(client, image) == "pending"


def test_after_a_retakes_undo_the_picture_shown_again_can_be_answered(client, upload, library):
    image, first = _cut_out_photo(client, upload, library)
    retake = _replace(client, image, 0).json()
    client.post("/api/remove-bg", json={"image_id": image})  # the retaken picture's own cutout, a newer one
    undo = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": retake["edit"]["revision"]})
    assert undo.status_code == 200, undo.text
    assert library._one("SELECT last_number n FROM photos WHERE id = ?", image)["n"] > first + 1
    res = client.put(f"/api/images/{image}/item-check", json={"answer": "yes", "cutout_revision": first})
    assert res.status_code == 200, res.text


def test_an_answer_never_makes_the_sellers_own_item_edit_conflict(client, upload, monkeypatch):
    monkeypatch.setenv("STUDIO_ITEMS", "1")
    image = upload(png(product_photo()))
    item = f"/api/items/{client.get('/api/images').json()['images'][0]['item_id']}"
    revision = client.get(item).json()["revision"]
    assert answer(client, image, "implied").status_code == 200  # sent along with Save
    res = client.patch(item, json={"base_revision": revision, "title": "Mug"})
    assert res.status_code == 200, res.text


def test_an_implied_yes_sent_at_the_same_moment_as_the_button_loses(client, upload, library, monkeypatch):
    image = upload(png(product_photo()))
    real, in_transaction = library._image, []

    def read(*args, **kwargs):
        in_transaction.append(library._in_tx)
        return real(*args, **kwargs)

    monkeypatch.setattr(library, "_image", read)
    library.set_item_check("local", image, "implied")
    assert in_transaction == [True], "read and written in one transaction: no other answer fits in between"


def test_old_events_go_also_when_no_new_one_comes(client, upload, library, monkeypatch):
    image = upload(png(product_photo()))
    client.post(f"/api/images/{image}/item-check/events", json={"event": "yes"})
    library.cleanup_expired()
    assert library._one("SELECT COUNT(*) n FROM item_check_events")["n"] == 1
    library._db.execute("UPDATE item_check_events SET at = at - ?", ((library_module.EVENTS_DAYS + 1) * 86400,))
    library.cleanup_expired()
    assert library._one("SELECT COUNT(*) n FROM item_check_events")["n"] == 0


def _names_in(path):
    db = sqlite3.connect(path)
    try:
        return [name for (name,) in db.execute("SELECT name FROM photos")]
    finally:
        db.close()


def test_every_upgrade_keeps_its_own_copy(client, upload, library):
    """Upgraded, rolled back, used, upgraded again: the second copy has what changed in between."""
    upload(png(product_photo()))
    db = library
    for name in ("first", "second"):  # within the same second: still a name of its own
        db._db.execute("UPDATE photos SET name = ?", (name,))
        db._db.execute("PRAGMA user_version = 9")
        db.close()
        db = library_module.Library(library.root)
    db.close()
    assert sorted(_names_in(p) for p in copies(library.root)) == [["first"], ["second"]]
    library_module.Library(library.root).close()
    assert len(copies(library.root)) == 2, "nothing to upgrade: no copy"


def test_an_upgrade_that_keeps_failing_does_not_fill_the_disk(client, upload, library, monkeypatch):
    upload(png(product_photo()))
    library._db.execute("PRAGMA user_version = 9")
    library.close()
    monkeypatch.setitem(library_module._UPGRADES, 9, "UPDATE photos SET no_such_column = 1;")
    for _ in range(3):
        with pytest.raises(sqlite3.OperationalError):
            library_module.Library(library.root)
    assert copies(library.root) == [], "library.db is still as it was"
    assert len(_names_in(library.root / "library.db")) == 1
    monkeypatch.undo()
