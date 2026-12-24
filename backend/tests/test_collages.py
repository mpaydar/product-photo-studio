import pytest
from PIL import Image

from backend.services import batch_work, collages as collages_module
from backend.services import library as library_module
from backend.services.picture_state import read_picture_state
from backend.services.render import render_picture

from .conftest import png, product_photo
from .test_safety import assert_error


def state(*image_ids, cutouts=None):
    cutouts = cutouts or {}
    return {"version": 1, "output": {"width": 200, "height": 100}, "layers": [
        {"id": f"l{i}", "photo": {"imageId": image}, "frame": {"x": i / len(image_ids), "y": 0,
                                                              "width": 1 / len(image_ids), "height": 1},
         "edit": {"source": {"removeBackground": image in cutouts, "cutoutRevision": cutouts.get(image)}}}
        for i, image in enumerate(image_ids)]}


@pytest.fixture
def photos(upload):
    return [upload(png(product_photo()), f"{n}.png") for n in "ab"]


def cut(client, library, image_id):
    client.post(f"/api/images/{image_id}/cutout")
    assert batch_work.process_next_photo(library)
    return client.get(f"/api/images/{image_id}/status").json()["version_revisions"]["nobg"]


def draw(owner_store, collage_id):
    body = owner_store.get("local", collage_id)
    picture = read_picture_state(body["state"])
    return render_picture(picture, *owner_store.sources("local", collage_id, picture))


def test_save_reopen_and_conflicts(client, photos):
    res = client.post("/api/collages", json={"state": state(*photos), "title": "Kit"})
    assert res.status_code == 201
    collage = res.json()
    url = f"/api/collages/{collage['id']}"
    body = client.get(url).json()
    assert (body["revision"], body["title"], body["state"]) == (1, "Kit", state(*photos))
    assert body["layers"]["l0"] == {"photo_exists": True, "edit_revision": 0, "cutout_ready": None}
    assert [c["id"] for c in client.get("/api/collages").json()["collages"]] == [collage["id"]]
    put = client.put(url, json={"state": state(photos[0]), "base_revision": 1})
    assert put.json()["revision"] == 2
    assert_error(client.put(url, json={"state": state(photos[0]), "base_revision": 1}), 409, "edit_conflict")
    assert client.get(f"{url}/files/{photos[0]}/0?size=preview").status_code == 200
    assert client.delete(url).json()["status"] == "deleted"
    assert_error(client.get(url), 404, "not_found")


def test_refused_states_and_other_owners(client, photos):
    assert_error(client.post("/api/collages", json={"state": {"version": 1}}), 422, "unsupported_edit")
    assert_error(client.post("/api/collages", json={"state": state("nobody")}), 404, "not_found")
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    from backend.app import app
    from backend.routers.common import current_owner

    app.dependency_overrides[current_owner] = lambda: "someone-else"
    try:
        assert_error(client.get(f"/api/collages/{collage}"), 404, "not_found")
        assert_error(client.post("/api/collages", json={"state": state(photos[0])}), 404, "not_found")
        assert client.get("/api/collages").json()["collages"] == []
    finally:
        app.dependency_overrides.clear()


def test_a_collage_keeps_its_own_copies(client, library, photos):
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    store = collages_module.get_collages()
    copy = store.copy_path("local", collage, photos[0], 0)
    assert copy.stat().st_nlink == 2, "a hard link while the photo exists"
    before = draw(store, collage).tobytes()
    # Edited elsewhere: the collage doesn't change, but says so
    client.put(f"/api/images/{photos[0]}/edit", json={"state": {"version": 1, "adjust": {"brightness": 0.5}},
                                                      "base_revision": 0})
    assert client.get(f"/api/collages/{collage}").json()["layers"]["l0"]["edit_revision"] == 1
    # Expired (a collage unused for its whole time no longer holds it): still drawn the same
    library._db.execute("UPDATE batches SET last_activity = last_activity - ? WHERE kind = 'single'",
                        (library_module.SINGLE_RETENTION + 1,))
    _age(library, "collage", collages_module.COLLAGE_RETENTION + 60)
    library.cleanup_expired()
    assert_error(client.get(f"/api/images/{photos[0]}"), 404, "not_found")
    assert draw(store, collage).tobytes() == before
    assert client.get(f"/api/collages/{collage}").json()["layers"]["l0"]["photo_exists"] is False
    # Saving again works with a photo that only the collage still has
    assert client.put(f"/api/collages/{collage}", json={"state": state(*photos), "base_revision": 1}).status_code == 200


def test_deleting_a_used_photo_asks_first(client, photos):
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    res = client.delete(f"/api/images/{photos[0]}")
    assert_error(res, 409, "used_in_collage")
    assert res.json()["error"]["collages"] == [collage]
    assert client.delete(f"/api/images/{photos[0]}?collages=keep").status_code == 200
    assert client.get(f"/api/collages/{collage}/files/{photos[0]}/0").status_code == 200
    assert client.delete(f"/api/images/{photos[1]}?collages=delete").status_code == 200
    assert_error(client.get(f"/api/collages/{collage}"), 404, "not_found")


def test_a_photo_in_a_batch_can_be_used_and_asks_before_removal(client):
    batch = client.post("/api/batches", json={}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                        data={"client_key": "a"}).json()["id"]
    client.post("/api/collages", json={"state": state(photo)})
    assert_error(client.delete(f"/api/batches/{batch}/photos/{photo}"), 409, "used_in_collage")
    assert client.delete(f"/api/batches/{batch}/photos/{photo}?collages=keep").status_code == 204


def test_a_cutout_finished_later_reaches_the_collage(client, library, photos):
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    url = f"/api/collages/{collage}"
    number = cut(client, library, photos[0])
    assert client.get(url).json()["layers"]["l0"]["cutout_ready"] == number
    store = collages_module.get_collages()
    # Unused until saved: an unused copy goes after a day, a used one stays
    client.put(url, json={"state": state(*photos, cutouts={photos[0]: number}), "base_revision": 1})
    client.put(url, json={"state": state(photos[1]), "base_revision": 2})
    library._db.execute("UPDATE collage_files SET unused_since = unused_since - ?",
                        (collages_module.UNUSED_COPY_RETENTION + 1,))
    store.cleanup()
    assert_error(client.get(f"{url}/files/{photos[0]}/{number}"), 404, "not_found")
    assert client.get(f"{url}/files/{photos[1]}/0").status_code == 200


def test_drawn_from_the_copies_with_the_cutout(client, library, photos):
    number = cut(client, library, photos[0])
    collage = client.post("/api/collages", json={"state": state(photos[0], cutouts={photos[0]: number})}).json()["id"]
    client.delete(f"/api/images/{photos[0]}?collages=keep")
    img = draw(collages_module.get_collages(), collage)
    assert img.size == (200, 100) and isinstance(img, Image.Image)


def test_collages_expire_after_a_month_without_use(client, library, photos):
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    library._db.execute("UPDATE batches SET last_activity = last_activity - ? WHERE kind = 'collage'",
                        (collages_module.COLLAGE_RETENTION + 1,))
    collages_module.get_collages().cleanup()
    assert_error(client.get(f"/api/collages/{collage}"), 404, "not_found")
    assert not (library.root / collage).exists()


def test_covers_are_never_lost_by_an_older_app(client, photos):
    url = f"/api/images/{photos[0]}/edit"
    covered = {"version": 2, "covers": [{"x": 0, "y": 0, "width": 0.5, "height": 0.1}]}
    assert client.put(url, json={"state": covered, "base_revision": 0}).status_code == 200
    assert_error(client.put(url, json={"state": {"version": 1}, "base_revision": 1}), 409, "covers_would_be_lost")
    assert client.put(url, json={"state": {"version": 2, "covers": []}, "base_revision": 1}).status_code == 200
    assert client.put(url, json={"state": None, "base_revision": 2}).status_code == 200, "deleting on purpose"


def labelled(image_id, text="Call 555-123-4567"):
    s = state(image_id)
    s["layers"][0]["label"] = {"text": text, "lines": [text], "corner": "free",
                               "box": {"x": 0, "y": 0.8, "width": 1, "height": 0.2}, "size": 0.1}
    return s


def make_file(client, library, collage, **settings):
    res = client.post(f"/api/collages/{collage}/exports", json=settings)
    assert res.status_code == 202 and res.json()["status"] == "waiting"
    assert batch_work.build_next_export(library)
    return client.get(f"/api/collages/{collage}/exports/{res.json()['id']}").json()


def test_the_file_is_made_in_the_background(client, library, photos):
    collage = client.post("/api/collages", json={"state": labelled(photos[0]), "title": "iMac kit"}).json()["id"]
    body = make_file(client, library, collage, format="png", marketplace="ebay")
    assert body["status"] == "done" and body["revision"] == 1
    assert body["warnings"] == [{"rule": "ebay-added-text", "count": 1}, {"rule": "ebay-contact", "count": 1},
                                {"rule": "ebay-min-size", "count": 1}]  # a 200 x 100 collage
    res = client.get(body["download_url"])
    assert res.status_code == 200 and 'filename="iMac-kit.png"' in res.headers["content-disposition"]
    with_label = Image.open(__import__("io").BytesIO(res.content))
    assert with_label.size == (200, 100)

    safe = make_file(client, library, collage, format="png", marketplace="ebay", safe=True)
    assert safe["warnings"] == [{"rule": "ebay-min-size", "count": 1}] and safe["safe"] is True  # size stays
    res = client.get(safe["download_url"])
    assert 'filename="iMac-kit-ebay.png"' in res.headers["content-disposition"]
    without = Image.open(__import__("io").BytesIO(res.content))
    assert without.getpixel((100, 95)) != with_label.getpixel((100, 95)), "the label is left out"
    # Facebook: only the reported rule about phone numbers, never a policy
    assert make_file(client, library, collage, marketplace="facebook")["warnings"] == [
        {"rule": "facebook-contact-reported", "count": 1}]


def test_files_wait_while_a_photo_is_in_the_model(client, library, photos, monkeypatch):
    collage = client.post("/api/collages", json={"state": state(photos[0])}).json()["id"]
    client.post(f"/api/collages/{collage}/exports", json={})
    monkeypatch.setattr(type(batch_work.model_process.models), "busy", property(lambda self: True))
    assert batch_work.build_next_export(library) is False
    monkeypatch.setattr(batch_work, "FILES_WAIT_FOR_MODEL", False)
    assert batch_work.build_next_export(library) is True


def test_other_owners_cannot_follow_or_download_files(client, library, photos):
    collage = client.post("/api/collages", json={"state": state(photos[0])}).json()["id"]
    body = make_file(client, library, collage)
    from backend.app import app
    from backend.routers.common import current_owner

    app.dependency_overrides[current_owner] = lambda: "someone-else"
    try:
        assert_error(client.get(body["download_url"]), 404, "not_found")
        assert_error(client.post(f"/api/collages/{collage}/exports", json={}), 404, "not_found")
    finally:
        app.dependency_overrides.clear()


def test_batch_zip_names_the_rules_and_can_be_ebay_safe(client, library):
    import io
    import zipfile

    batch = client.post("/api/batches", json={"marketplaces": ["ebay"]}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                        data={"client_key": "a"}).json()["id"]
    assert batch_work.process_next_photo(library)
    text = {"id": "t", "text": "Call 555-123-4567", "lines": ["Call 555-123-4567"], "y": 0.9, "size": 0.1}
    client.put(f"/api/batches/{batch}/photos/{photo}/edit", json={"state": {"version": 1, "texts": [text]},
                                                                  "base_revision": 0})
    plain = client.post(f"/api/batches/{batch}/exports", json={"marketplaces": ["ebay"]}).json()
    assert {w["code"] for w in plain["warnings"]} == {"ebay-added-text", "ebay-contact"}
    safe = client.post(f"/api/batches/{batch}/exports", json={"marketplaces": ["ebay"], "safe": True}).json()
    assert safe["warnings"] == []
    while batch_work.build_next_export(library):
        pass
    names = zipfile.ZipFile(io.BytesIO(client.get(client.get(
        f"/api/batches/{batch}/exports/{safe['id']}").json()["download_url"]).content)).namelist()
    assert len(names) == 1 and names[0].endswith("-ebay.jpg"), names


def _files(library, collage, image_id):
    return sorted(p.name for p in (library.root / collage).glob(f"{image_id}-*"))


def test_a_photo_removed_for_good_leaves_nothing_behind(client, library, photos):
    """For a photo that shows something private: out of the collage at once, with no undo."""
    a, b = photos
    collage = client.post("/api/collages", json={"state": state(a, b)}).json()["id"]
    client.get(f"/api/collages/{collage}/files/{b}/0", params={"size": "preview"})  # a phone preview of it
    made = make_file(client, library, collage)
    assert _files(library, collage, b) and made["status"] == "done"
    res = client.put(f"/api/collages/{collage}", json={"state": state(a), "base_revision": 1, "purge": [b]})
    assert res.status_code == 200, res.text
    assert _files(library, collage, b) == [], "its copy and its preview are gone"
    assert not list((library.root / collage).glob("export-*")), "files drawn with it are gone"
    assert_error(client.get(f"/api/collages/{collage}/exports/{made['id']}"), 404, "not_found")
    assert_error(client.get(f"/api/collages/{collage}/files/{b}/0"), 404, "not_found")
    assert _files(library, collage, a), "the other photo is untouched"
    assert draw(collages_module.get_collages(), collage).size == (200, 100)
    assert client.delete(f"/api/images/{b}").status_code == 200, "no collage uses it now: nothing to ask"


def test_purge_refuses_a_photo_still_in_the_collage(client, photos):
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    res = client.put(f"/api/collages/{collage}", json={"state": state(*photos), "base_revision": 1,
                                                       "purge": [photos[1]]})
    assert_error(res, 422, "purge_in_use")
    assert client.get(f"/api/collages/{collage}").json()["revision"] == 1


def test_without_purge_a_removed_photo_is_kept_a_day_for_undo(client, library, photos):
    a, b = photos
    collage = client.post("/api/collages", json={"state": state(a, b)}).json()["id"]
    client.get(f"/api/collages/{collage}/files/{b}/0", params={"size": "preview"})
    client.put(f"/api/collages/{collage}", json={"state": state(a), "base_revision": 1})
    assert _files(library, collage, b)
    library._db.execute("UPDATE collage_files SET unused_since = unused_since - ?",
                        (collages_module.UNUSED_COPY_RETENTION + 1,))
    collages_module.get_collages().cleanup()
    assert _files(library, collage, b) == [], "after a day the copy goes, with its preview"


def test_deleting_a_retaken_photo_takes_the_old_pixels_out_of_collages(client, library, photos):
    a, b = photos
    collage = client.post("/api/collages", json={"state": state(a, b)}).json()["id"]
    res = client.post(f"/api/images/{b}/replace", files={"file": ("b.png", png(product_photo((180, 180))))},
                      data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    kept = [name for name in _files(library, collage, b) if "-was" in name]
    assert kept, "the retake kept the collage's old copy, for Undo"
    client.delete(f"/api/images/{b}", params={"collages": "keep"})
    assert [name for name in _files(library, collage, b) if "-was" in name] == []


def _age(library, kind, seconds):
    library._db.execute("UPDATE batches SET last_activity = last_activity - ? WHERE kind = ?", (seconds, kind))


def test_a_saved_collage_keeps_its_photos_as_long_as_it_lasts(client, library, photos):
    a, b = photos
    collage = client.post("/api/collages", json={"state": state(a, b)}).json()
    _age(library, "single", library_module.SINGLE_RETENTION + 60)
    library.cleanup_expired()
    assert client.get(f"/api/images/{a}").status_code == 200, "kept: a saved collage uses it"
    status = client.get(f"/api/images/{a}/status").json()
    assert status["expires_at"] == collage["expires_at"], "kept until the collage goes"
    # Taken out of the collage: it expires as usual again
    client.put(f"/api/collages/{collage['id']}", json={"state": state(a), "base_revision": 1})
    _age(library, "single", library_module.SINGLE_RETENTION + 60)
    library.cleanup_expired()
    assert client.get(f"/api/images/{a}").status_code == 200
    assert_error(client.get(f"/api/images/{b}"), 404, "not_found")
    # The collage itself unused for its whole time: then its photos go too
    _age(library, "collage", collages_module.COLLAGE_RETENTION + 60)
    _age(library, "single", library_module.SINGLE_RETENTION + 60)
    library.cleanup_expired()
    assert_error(client.get(f"/api/images/{a}"), 404, "not_found")


def test_a_batch_used_in_a_collage_is_kept_too(client, library):
    batch = client.post("/api/batches", json={"marketplaces": ["ebay"]}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                        data={"client_key": "a"}).json()["id"]
    assert batch_work.process_next_photo(library)
    collage = client.post("/api/collages", json={"state": state(photo)}).json()
    _age(library, "batch", library_module.UNFINISHED_RETENTION + 60)
    library.cleanup_expired()
    body = client.get(f"/api/batches/{batch}").json()
    assert body["expires_at"] == collage["expires_at"]


COVER = {"x": 0.1, "y": 0.2, "width": 0.5, "height": 0.1}


def test_newer_hidden_parts_on_a_photo_are_asked_about_never_left_out(client, library, photos):
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    url = f"/api/collages/{collage}"
    assert client.get(url).json()["layers_covers_outdated"] == []
    # The seller hides a serial on the photo after it went into the collage
    edit = {"version": 2, "covers": [COVER]}
    assert client.put(f"/api/images/{photos[0]}/edit", json={"state": edit, "base_revision": 0}).status_code == 200
    assert client.get(url).json()["layers_covers_outdated"] == ["l0"], "the app asks before Download and Share"
    res = client.post(f"{url}/exports", json={})
    assert_error(res, 409, "layer_covers_outdated")
    assert res.json()["error"]["layers"] == ["l0"]
    assert library._one("SELECT COUNT(*) n FROM exports")["n"] == 0, "no file made"
    # The seller chose to save anyway, after being asked
    assert make_file(client, library, collage, accept_outdated_covers=True)["status"] == "done"
    # Or updates the collage: its copy gets the cover, and nothing is outdated
    s = state(*photos)
    s["layers"][0]["edit"] = {**s["layers"][0]["edit"], "version": 2, "covers": [COVER]}
    assert client.put(url, json={"state": s, "base_revision": 1}).status_code == 200
    assert client.get(url).json()["layers_covers_outdated"] == []
    assert make_file(client, library, collage)["status"] == "done"


def test_a_file_says_whether_the_collage_changed_since(client, library, photos):
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    made = make_file(client, library, collage)
    assert made["current"] is True
    assert client.put(f"/api/collages/{collage}", json={"state": state(photos[0]), "base_revision": 1}).status_code == 200
    again = client.get(f"/api/collages/{collage}/exports/{made['id']}").json()
    assert again["current"] is False and again["revision"] == 1
    assert client.get(made["download_url"]).status_code == 200, "an older file can still be downloaded on purpose"


@pytest.mark.parametrize("change, outdated", [
    ({"x": 0.3}, True),  # moved
    ({"width": 0.7}, True),  # enlarged
    ({"style": "mosaic"}, False),  # the photo's cover got weaker: the solid copy still hides it
    ({"width": 0.3}, False),  # smaller: inside the copy
])
def test_a_moved_enlarged_or_stronger_cover_counts_as_new(client, photos, change, outdated):
    s = state(*photos)
    s["layers"][0]["edit"] = {**s["layers"][0]["edit"], "version": 2, "covers": [COVER]}
    collage = client.post("/api/collages", json={"state": s}).json()["id"]
    cover = {**COVER, **change}
    edit = {"version": 3 if "style" in cover else 2, "covers": [cover]}
    assert client.put(f"/api/images/{photos[0]}/edit", json={"state": edit, "base_revision": 0}).status_code == 200
    assert client.get(f"/api/collages/{collage}").json()["layers_covers_outdated"] == (["l0"] if outdated else [])


def test_mosaic_in_the_copy_does_not_hide_a_solid_cover(client, photos):
    s = state(*photos)
    s["layers"][0]["edit"] = {**s["layers"][0]["edit"], "version": 3, "covers": [{**COVER, "style": "mosaic"}]}
    collage = client.post("/api/collages", json={"state": s}).json()["id"]
    edit = {"version": 2, "covers": [COVER]}
    assert client.put(f"/api/images/{photos[0]}/edit", json={"state": edit, "base_revision": 0}).status_code == 200
    assert client.get(f"/api/collages/{collage}").json()["layers_covers_outdated"] == ["l0"]


def test_hide_them_too_ends_the_question_however_the_layer_is_cropped_or_turned(client, photos):
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    url = f"/api/collages/{collage}"
    edit = {"version": 2, "covers": [COVER], "crop": {"x": 0.2, "y": 0.1, "width": 0.6, "height": 0.8},
            "orient": {"rotate": 90, "flip": True}}
    assert client.put(f"/api/images/{photos[0]}/edit", json={"state": edit, "base_revision": 0}).status_code == 200
    assert client.get(url).json()["layers_covers_outdated"] == ["l0"]
    s = state(*photos)  # the layer keeps its own framing: uncropped, unturned
    s["layers"][0]["edit"] = {**s["layers"][0]["edit"], "version": 2, "covers": [COVER]}
    assert client.put(url, json={"state": s, "base_revision": 1}).status_code == 200
    assert client.get(url).json()["layers_covers_outdated"] == []


def test_after_a_retake_the_layer_draws_the_new_picture_and_asks_about_its_covers(client, library, photos):
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    url = f"/api/collages/{collage}"
    res = client.post(f"/api/images/{photos[0]}/replace", files={"file": ("new.png", png(product_photo((320, 240))))},
                      data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    drawn = client.get(f"/api/collages/{collage}/files/{photos[0]}/0")
    assert Image.open(__import__("io").BytesIO(drawn.content)).size == (320, 240), "the retake reached the collage"
    edit = {"version": 2, "covers": [COVER]}  # hidden on the new picture
    assert client.put(f"/api/images/{photos[0]}/edit", json={"state": edit, "base_revision": 0}).status_code == 200
    body = client.get(url).json()
    assert body["layers_covers_outdated"] == ["l0"]
    s = body["state"]
    s["layers"][0]["edit"] = {**s["layers"][0]["edit"], "version": 2, "covers": [COVER]}  # "Hide them too"
    assert client.put(url, json={"state": s, "base_revision": body["revision"]}).status_code == 200
    assert client.get(url).json()["layers_covers_outdated"] == []


def _collage_with_own_cover(client, photos):
    s = state(*photos)
    s["layers"][0]["edit"] = {**s["layers"][0]["edit"], "version": 2, "covers": [COVER]}  # hidden in the collage only
    return client.post("/api/collages", json={"state": s}).json()["id"]


def _retake(client, image_id):
    res = client.post(f"/api/images/{image_id}/replace", files={"file": ("new.png", png(product_photo((320, 240))))},
                      data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    return res.json()


def test_covers_a_retake_removed_from_a_layer_are_asked_about_until_seen(client, library, photos):
    collage = _collage_with_own_cover(client, photos)
    url = f"/api/collages/{collage}"
    assert client.get(url).json()["layers_covers_dropped"] == []
    _retake(client, photos[0])
    body = client.get(url).json()
    assert body["layers_covers_dropped"] == ["l0"] and body["layers_covers_outdated"] == []
    res = client.post(f"{url}/exports", json={})
    assert_error(res, 409, "layer_covers_dropped")
    assert res.json()["error"]["layers"] == ["l0"]
    assert make_file(client, library, collage, accept_dropped_covers=True)["status"] == "done"
    # An ordinary save doesn't end it; only the seller's acknowledgement does
    assert client.put(url, json={"state": body["state"], "base_revision": body["revision"]}).status_code == 200
    assert client.get(url).json()["layers_covers_dropped"] == ["l0"]
    assert client.put(url, json={"state": body["state"], "base_revision": body["revision"] + 1,
                                 "ack_covers_dropped": ["l0"]}).status_code == 200
    assert client.get(url).json()["layers_covers_dropped"] == []
    assert make_file(client, library, collage)["status"] == "done"


def test_undoing_the_retake_ends_it(client, photos):
    collage = _collage_with_own_cover(client, photos)
    url = f"/api/collages/{collage}"
    replaced = _retake(client, photos[0])
    undo = client.post(f"/api/images/{photos[0]}/replace/undo", json={"base_revision": replaced["edit"]["revision"]})
    assert undo.status_code == 200, undo.text
    body = client.get(url).json()
    assert body["layers_covers_dropped"] == [], "the undo brought its covers back"
    assert body["state"]["layers"][0]["edit"]["covers"] == [COVER]


def test_new_covers_and_the_apps_own_sync_do_not_end_it(client, photos):
    collage = _collage_with_own_cover(client, photos)
    url = f"/api/collages/{collage}"
    _retake(client, photos[0])
    body = client.get(url).json()
    # The browser saves the cleared layer it was told about (the retake's answer): still asked
    assert client.put(url, json={"state": body["state"], "base_revision": body["revision"]}).status_code == 200
    assert client.get(url).json()["layers_covers_dropped"] == ["l0"]
    # "Hide them too" adds the photo's covers: they don't hide what only the collage hid
    body = client.get(url).json()
    s = body["state"]
    s["layers"][0]["edit"] = {**s["layers"][0]["edit"], "version": 2, "covers": [{**COVER, "x": 0.4}]}
    assert client.put(url, json={"state": s, "base_revision": body["revision"]}).status_code == 200
    assert client.get(url).json()["layers_covers_dropped"] == ["l0"]


def test_a_file_is_made_only_of_the_revision_the_app_checked(client, library, photos):
    collage = client.post("/api/collages", json={"state": state(*photos)}).json()["id"]
    url = f"/api/collages/{collage}"
    assert make_file(client, library, collage, base_revision=1)["revision"] == 1
    # Another device saves between this device's check and its request
    assert client.put(url, json={"state": state(photos[0]), "base_revision": 1}).status_code == 200
    assert_error(client.post(f"{url}/exports", json={"base_revision": 1}), 409, "edit_conflict")
    assert library._one("SELECT COUNT(*) n FROM exports")["n"] == 1, "nothing made of the other version"
    assert make_file(client, library, collage, base_revision=2)["revision"] == 2
    assert make_file(client, library, collage)["revision"] == 2, "an older app without it: as before"
