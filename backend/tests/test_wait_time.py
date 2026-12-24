"""Using the waiting time: honest progress, the first guess, and listing drafts."""
import io

import numpy as np
import pytest
from PIL import Image

from backend.services import batch_work, bg_removal, guess, library as library_module

from .conftest import png, product_photo
from .test_safety import assert_error


def run(library):
    return batch_work.process_next_photo(library)


def jpeg(size=(400, 300)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, (120, 130, 140)).save(buf, "JPEG")
    return buf.getvalue()


@pytest.fixture
def guesses(monkeypatch):
    """The detector, replaced: rows of (x, y, width, height, score, class) in the photo's pixels."""
    rows = []
    monkeypatch.setattr(guess, "available", lambda: True)
    monkeypatch.setattr(guess, "_detect", lambda rgb: (np.array(rows, np.float32).reshape(-1, 6),
                                                       ["person", "laptop", "cell phone", "chair"]))
    return rows


def settled():
    guess._worker.submit(lambda: None).result(5)


def test_progress_follows_the_real_steps(client, library, upload, monkeypatch):
    photo = f"/api/images/{upload(png(product_photo()))}"
    assert client.get(f"{photo}/status").json()["progress"] is None, "no cutout asked for"
    queued = client.post(f"{photo}/cutout").json()["progress"]
    assert queued["stage"] == "queued" and queued["queue_ahead"] == 0 and queued["started_at"] is None
    seen = []
    real_set_stage = library.set_stage

    def watch(photo_id, stage):
        seen.append(client.get(f"{photo}/status").json()["progress"])
        real_set_stage(photo_id, stage)
        seen.append(client.get(f"{photo}/status").json()["progress"])

    monkeypatch.setattr(library, "set_stage", watch)
    assert run(library)
    finding, edges = seen
    assert finding["stage"] == "finding" and finding["started_at"] and finding["stage_started_at"]
    assert edges["stage"] == "edges" and edges["started_at"] == finding["started_at"]
    done = client.get(f"{photo}/status").json()
    assert done["progress"]["stage"] == "done" and done["progress"]["finished_at"] >= done["progress"]["started_at"]
    assert done["expires_at"].endswith("Z")


def test_queue_ahead_is_the_real_count(client, library, upload):
    batch = client.post("/api/batches", json={}).json()["id"]
    other = client.post("/api/batches", json={}).json()["id"]
    for b in (batch, other):
        for key in "abc":
            client.post(f"/api/batches/{b}/photos", files={"file": ("a.png", png(product_photo()))},
                        data={"client_key": key})
    single = f"/api/images/{upload(png(product_photo()))}"
    client.post(f"{single}/cutout")
    assert client.get(f"{single}/status").json()["progress"]["queue_ahead"] == 0, "single photos go first"
    ahead = [p["progress"]["queue_ahead"] for p in client.get(f"/api/batches/{batch}").json()["photos"]]
    # the single photo, then the batches in turns: batch's a, other's a, batch's b, other's b, ...
    assert ahead == [1, 3, 5]
    assert [p["progress"]["queue_ahead"] for p in client.get(f"/api/batches/{other}").json()["photos"]] == [2, 4, 6]
    order = []
    while (job := library.claim()) is not None:
        order.append(job.photo_id)
        library.fail(job, "source_unreadable")  # out of the way, so the next is claimed
    photos = {b: [p["id"] for p in client.get(f"/api/batches/{b}").json()["photos"]] for b in (batch, other)}
    assert order[1:] == [photos[batch][0], photos[other][0], photos[batch][1], photos[other][1],
                         photos[batch][2], photos[other][2]]


def test_a_failed_cutout_says_so(client, library, upload, monkeypatch):
    photo = f"/api/images/{upload(png(product_photo()))}"
    client.post(f"{photo}/cutout")
    monkeypatch.setattr(bg_removal, "predict", lambda *a, **k: (_ for _ in ()).throw(OSError("x")))
    while run(library):
        pass
    assert client.get(f"{photo}/status").json()["progress"]["stage"] == "failed"


def test_the_guess_names_a_listing_category(client, upload, guesses):
    guesses += [[0, 0, 300, 200, 0.9, 0],  # a person, surer, but no listing category
                [10, 10, 200, 150, 0.71, 1],  # a laptop
                [5, 5, 20, 20, 0.95, 2]]  # a phone, too small to be the item
    image = upload(jpeg(), "a.jpg")
    settled()
    body = client.get(f"/api/images/{image}/status").json()
    assert body["guess_state"] == "done" and body["guess"] == {"label": "laptop", "category": "laptop", "score": 0.71}
    assert client.get("/api/rules").json()["guess_categories"]["cell phone"] == "phone"


def test_no_sure_guess_is_none(client, upload, guesses):
    guesses += [[10, 10, 200, 150, 0.39, 1], [10, 10, 200, 150, 0.9, 3]]
    image = upload(jpeg(), "a.jpg")
    settled()
    body = client.get(f"/api/images/{image}/status").json()
    assert (body["guess"], body["guess_state"]) == (None, "none")


def test_without_the_detector_there_is_no_guess(client, upload):
    body = client.get(f"/api/images/{upload(jpeg(), 'a.jpg')}/status").json()
    assert (body["guess"], body["guess_state"]) == (None, "none")


def test_batch_photos_are_guessed_too(client, guesses):
    guesses.append([10, 10, 200, 150, 0.8, 2])
    batch = client.post("/api/batches", json={}).json()["id"]
    added = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.jpg", jpeg())}, data={"client_key": "a"})
    assert added.json()["guess_state"] in ("pending", "done")
    settled()
    photo = client.get(f"/api/batches/{batch}").json()["photos"][0]
    assert photo["guess"]["category"] == "phone"
    again = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.jpg", jpeg())}, data={"client_key": "a"})
    assert again.status_code == 200 and again.json()["id"] == photo["id"], "a resend is the same photo"


def test_a_guess_lost_in_a_restart_is_none(library, tmp_path):
    batch = library.add_image("me", "a.png", 1, batch_work.prepare_upload(png(product_photo())))
    library.set_guess(batch, None, pending=True)
    library.recover()
    assert library._one("SELECT guess FROM photos WHERE id = ?", batch)["guess"] == "none"


def test_a_listing_merges_field_by_field(client, upload):
    url = f"/api/images/{upload(png(product_photo()))}/listing"
    empty = client.get(url).json()
    assert empty["revision"] == 0 and empty["included"] == [] and empty["title"] == {
        "ebay": None, "facebook": None, "mercari": None, "swappa": None, "poshmark": None}
    first = client.patch(url, json={"category": "laptop", "guess_label": "laptop", "guess_confirmed": True}).json()
    assert first["revision"] == 1
    client.patch(url, json={"brand": "Dell", "title": {"ebay": "Dell Laptop"}, "cards_done": ["what", "brand"]})
    after = client.patch(url, json={"title": {"facebook": "Dell laptop, works"}, "tested": "issue",
                                    "issue_note": "Battery holds 1 hour"}).json()
    listing = after["listing"]
    assert after["revision"] == 3 == listing["revision"] and listing["updated_at"].endswith("Z")
    assert listing["category"] == "laptop" and listing["brand"] == "Dell" and listing["guess_confirmed"] is True
    assert listing["title"] == {"ebay": "Dell Laptop", "facebook": "Dell laptop, works", "mercari": None,
                                "swappa": None, "poshmark": None}
    assert client.get(url).json() == listing
    cleared = client.patch(url, json={"brand": None}).json()["listing"]
    assert cleared["brand"] is None and cleared["category"] == "laptop"


@pytest.mark.parametrize("patch", [{"category": "toaster"}, {"brand": "x" * 41}, {"unknown": 1},
                                   {"included": ["x"] * 13}, {"title": {"etsy": "x"}},
                                   {"description": {"ebay": "x" * 4001}}, {"cards_done": [""]}, {"condition": "used"}])
def test_a_listing_refuses_what_it_does_not_know(client, upload, patch):
    url = f"/api/images/{upload(png(product_photo()))}/listing"
    assert_error(client.patch(url, json=patch), 422, "invalid_listing")
    assert client.get(url).json()["revision"] == 0


def test_a_listing_goes_with_its_photo_and_stays_through_a_retake(client, upload, library):
    image = upload(png(product_photo()))
    url = f"/api/images/{image}/listing"
    client.patch(url, json={"brand": "Dell"})
    edit = client.get(f"/api/images/{image}/edit").json()
    res = client.post(f"/api/images/{image}/replace", files={"file": ("b.png", png(product_photo((180, 180))))},
                      data={"base_revision": str(edit["revision"])})
    assert res.status_code == 200, res.text
    assert client.get(url).json()["brand"] == "Dell"
    client.delete(f"/api/images/{image}")
    assert library._one("SELECT COUNT(*) n FROM listings")["n"] == 0
    assert_error(client.get(url), 404, "not_found")


def test_an_item_keeps_its_listing_until_it_is_gone(client, library):
    batch = client.post("/api/batches", json={}).json()["id"]
    ids = [client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                       data={"client_key": key}).json()["id"] for key in "abc"]
    grouping = client.get(f"/api/batches/{batch}").json()["grouping_revision"]
    res = client.put(f"/api/batches/{batch}/items", json={"grouping_revision": grouping, "items": [
        {"id": None, "photo_ids": ids[:2], "sku": None}, {"id": None, "photo_ids": ids[2:], "sku": None}]})
    assert res.status_code == 200, res.text
    first, second = [item["id"] for item in client.get(f"/api/batches/{batch}").json()["items"]]
    for item, brand in ((first, "Dell"), (second, "HP")):
        client.patch(f"/api/batches/{batch}/items/{item}/listing", json={"brand": brand})
    # Merged into the first: its listing stays, the second's goes
    grouping = client.get(f"/api/batches/{batch}").json()["grouping_revision"]
    client.put(f"/api/batches/{batch}/items", json={"grouping_revision": grouping, "items": [
        {"id": first, "photo_ids": ids, "sku": None}]})
    assert client.get(f"/api/batches/{batch}/items/{first}/listing").json()["brand"] == "Dell"
    assert_error(client.get(f"/api/batches/{batch}/items/{second}/listing"), 404, "not_found")
    assert library._one("SELECT COUNT(*) n FROM listings")["n"] == 1
    assert_error(client.get(f"/api/batches/{batch}/items/nope/listing"), 404, "not_found")


def test_an_older_library_is_upgraded(tmp_path):
    lib = library_module.Library(tmp_path)
    lib._db.executescript("ALTER TABLE photos DROP COLUMN stage; ALTER TABLE photos DROP COLUMN stage_started;"
                          " ALTER TABLE photos DROP COLUMN guess; DROP TABLE listings; ALTER TABLE revisions DROP COLUMN edge_check;"
                          " ALTER TABLE batches DROP COLUMN title; ALTER TABLE batches DROP COLUMN category;"
                          " ALTER TABLE batches DROP COLUMN no_wear; ALTER TABLE batches DROP COLUMN item_revision;"
                          " ALTER TABLE photos DROP COLUMN shot_id; ALTER TABLE photos DROP COLUMN shot_index; ALTER TABLE photos DROP COLUMN real_background; ALTER TABLE photos DROP COLUMN item_check;"
                          " PRAGMA user_version = 5;")
    lib.close()
    lib = library_module.Library(tmp_path)
    assert lib._one("PRAGMA user_version")[0] == library_module.SCHEMA_VERSION == 10
    assert lib.made_before_colours
    assert lib._one("SELECT COUNT(*) n FROM listings")["n"] == 0
    lib.close()


def test_mercari_and_swappa_and_older_poshmark_drafts(client, upload):
    url = f"/api/images/{upload(png(product_photo()))}/listing"
    listing = client.patch(url, json={"title": {"mercari": "Dell Latitude 7490", "swappa": "Dell Latitude 7490 i5"},
                                      "description": {"poshmark": "kept from before"}}).json()["listing"]
    assert listing["title"]["mercari"] == "Dell Latitude 7490" and listing["title"]["swappa"] == "Dell Latitude 7490 i5"
    assert listing["description"]["poshmark"] == "kept from before"
    assert client.patch(url, json={"title": {"offerup": "x"}}).status_code == 422, "OfferUp uses Facebook's text"


NEW_CATEGORIES = ["ram", "ssd", "graphics_card", "desktop", "charger"]
OLD_CATEGORIES = ["laptop", "phone", "tablet", "console", "camera", "headphones", "watch", "monitor", "other"]


@pytest.mark.parametrize("category", NEW_CATEGORIES + OLD_CATEGORIES)
def test_every_category_is_kept_through_the_library(client, upload, library, category):
    image = upload(png(product_photo()))
    url = f"/api/images/{image}/listing"
    assert client.patch(url, json={"category": category}).json()["listing"]["category"] == category
    assert client.get(url).json()["category"] == category
    reopened = library_module.Library(library.root)  # as stored, read again from disk
    try:
        assert reopened.listing("local", image_id=image)["category"] == category
    finally:
        reopened.close()


def test_desktop_is_the_same_word_as_the_sold_search(client):
    import json
    from pathlib import Path

    sold = json.loads((Path(__file__).parents[2] / "frontend/src/listing/soldSearch.json").read_text())
    assert "desktop" in json.dumps(sold)


def test_a_stored_draft_with_an_unknown_category_still_loads(client, upload, library):
    image = upload(png(product_photo()))
    url = f"/api/images/{image}/listing"
    client.patch(url, json={"brand": "Dell"})
    library._db.execute("UPDATE listings SET state = json_set(state, '$.category', 'toaster')")
    assert client.get(url).json()["category"] == "toaster", "kept as stored, as before"
    assert client.patch(url, json={"brand": "HP"}).json()["listing"]["category"] == "toaster"
