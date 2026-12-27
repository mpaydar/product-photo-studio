"""Depth, sent with a photo (services/photo_extras.py): recorded, private, and never in the way.
Every map here is made up."""
import io
import json
import logging
import zipfile

import numpy as np
import pytest
from PIL import Image

from backend.services import batch_work, photo_extras
from backend.services import library as library_module

from .conftest import png, product_photo
from .test_collages import state

DEPTH_INFO = {"v": 1, "width": 64, "height": 48, "kind": "depth", "accuracy": "absolute", "quality": "high",
              "filtered": False, "source": "builtInLiDARDepthCamera", "applied_orientation": 1, "zoom": 1.0,
              "from": "photo", "dt_ms": 0,
              "calibration": {"fx": 50.5, "fy": 50, "cx": 32, "cy": 24, "width": 64, "height": 48}}


def points(near=0.5, size=(64, 48)) -> np.ndarray:
    values = np.full(size[::-1], 1.25, "<f2")
    values[5:15, 5:20] = near
    values[-1, -1] = np.nan
    return values


def depth(data=None, **info):
    return {"files": {"depth": ("d", points().tobytes() if data is None else data)},
            "data": {"depth_info": json.dumps({**DEPTH_INFO, **info})}}


def photo(size=(400, 300)) -> bytes:
    return png(product_photo(size))


@pytest.fixture
def send(client):
    def _send(*extras, data=None, **form):
        files, fields = {"files": ("a.png", data or photo())}, dict(form)
        for extra in extras:
            files.update(extra["files"])
            fields.update(extra["data"])
        res = client.post("/api/upload", files=files, data=fields)
        assert res.status_code == 200, res.text
        (image,) = res.json()["images"]
        return image
    return _send


@pytest.fixture
def retake(client):
    def _retake(i, *extras, size=(320, 240)):
        files, fields = {"file": ("b.png", photo(size))}, {"base_revision": "0"}
        for extra in extras:
            files.update(extra["files"])
            fields.update(extra["data"])
        res = client.post(f"/api/images/{i}/replace", files=files, data=fields)
        assert res.status_code == 200, res.text
        return res.json()
    return _retake


@pytest.fixture
def status(client):
    return lambda i: client.get(f"/api/images/{i}/status").json()


def kept_files(library) -> list[str]:
    return sorted(p.name for p in library.root.rglob("*-*") if p.name.endswith("-depth.bin"))


def near(library, i) -> float:
    path, info = library.photo_extra(i, "depth")
    return float(photo_extras.load(path, info)[10, 10])


def on_disk(library, i) -> int:
    folder = library._one("SELECT batch_id FROM photos WHERE id = ?", i)["batch_id"]
    return sum(p.stat().st_size for p in (library.root / folder).glob(f"{i}*"))


def counted(library, i) -> int:
    return library._one("SELECT stored_bytes n FROM photos WHERE id = ?", i)["n"]


def cut_out(client, library, i):
    assert client.post(f"/api/images/{i}/cutout").status_code < 300
    while batch_work.process_next_photo(library):
        pass


def test_it_is_kept_as_sent(client, library, send, status):
    image = send(depth())
    i = image["image_id"]
    assert (image["has_depth"], image["cutout_depth"]) == (True, {})
    assert not [k for k in image if k.endswith("_error")]
    path, info = library.photo_extra(i, "depth")
    assert path.read_bytes() == points().tobytes()
    assert {k: info[k] for k in DEPTH_INFO} == DEPTH_INFO and info["valid"] == round(1 - 1 / (64 * 48), 4)
    got = photo_extras.load(path, info)
    assert got.dtype == np.float32 and np.array_equal(got, points().astype(np.float32), equal_nan=True)
    assert counted(library, i) == on_disk(library, i)
    cut_out(client, library, i)
    for shown in (status(i), client.get("/api/images").json()["images"][0]):
        assert (shown["has_depth"], shown["cutout_depth"]) == (True, {"1": "not_used"})


def test_without_it_nothing_is_kept(client, library, send, status):
    i = send()["image_id"]
    cut_out(client, library, i)
    shown = status(i)
    assert (shown["has_depth"], shown["cutout_depth"]) == (False, {"1": "none"})
    assert kept_files(library) == [] and library.photo_extra(i, "depth") is None


def test_the_cutout_is_the_same_byte_for_byte(client, library, send, monkeypatch):
    def never(*args):
        raise AssertionError("it is only recorded")

    monkeypatch.setattr(photo_extras, "load", never)
    results = []
    for extras in ((), (depth(),)):
        i = send(*extras)["image_id"]
        cut_out(client, library, i)
        results.append([client.get(f"/api/images/{i}", params=p).content for p in ({}, {"version": "nobg"})])
    assert results[0][0] == photo() and results[0][1] != results[0][0]
    assert all(r == results[0] for r in results)


BAD_DEPTH = {
    "short": depth(points().tobytes()[:-1]), "long": depth(points().tobytes() + b"\0"), "nothing": depth(b""),
    "huge": depth(b"\0" * (photo_extras.MAX_BYTES + 1)),
    "too many points": depth(b"\0" * 100, width=2048, height=2048), "a side too small": depth(width=16, height=192),
    "a quarter turned": depth(width=48, height=64), "another turn": depth(applied_orientation=6),
    "only holes": depth(np.full((48, 64), np.nan, "<f2").tobytes()),
    "only infinite": depth(np.full((48, 64), np.inf, "<f2").tobytes()), "zero metres": depth(b"\0" * (64 * 48 * 2)),
    "a float width": depth(width=64.0), "true": depth(width=True), "no kind": depth(kind=None),
    "a list": depth(kind=["depth"]), "version 2": depth(v=2), "a number that isn't one": depth(zoom=float("nan")),
    "a path as source": depth(source="../../etc"), "half a calibration": depth(calibration={"fx": 1}),
    "no JSON": {"files": depth()["files"], "data": {"depth_info": "{"}},
    "deep JSON": {"files": depth()["files"], "data": {"depth_info": "[" * 8000}},
    "a list as info": {"files": depth()["files"], "data": {"depth_info": "[]"}},
    "long info": depth(more="x" * photo_extras.MAX_INFO_BYTES),
    "no info": {"files": depth()["files"], "data": {}}, "only info": {"files": {}, "data": depth()["data"]},
    "text instead of a file": {"files": {}, "data": {**depth()["data"], "depth": "abc"}},
    "a file instead of text": {"files": {**depth()["files"], "depth_info": ("i", b"{}")}, "data": {}},
}
@pytest.mark.parametrize("name", BAD_DEPTH)
def test_a_bad_map_never_costs_the_photo(client, library, send, name):
    image = send(BAD_DEPTH[name])
    assert image["depth_error"]["code"] == "invalid_depth" and image["depth_error"]["message"]
    assert not image["has_depth"]
    assert client.get(f"/api/images/{image['image_id']}").content == photo()
    assert kept_files(library) == []


def test_an_error_nobody_thought_of_costs_nothing_and_says_nothing_private(send, monkeypatch, caplog):
    def broken(data, info):
        raise RuntimeError(f"secret {info['source']}")

    monkeypatch.setattr(photo_extras, "_depth", broken)
    caplog.set_level(logging.DEBUG)
    image = send(depth(source="secret"))
    assert image["depth_error"]["code"] == "invalid_depth" and "secret" not in caplog.text


def test_disparity_may_be_zero_or_below_and_the_live_map_is_small_enough(library, send):
    values = np.full((240, 320), -0.5, "<f2")
    i = send(depth(values.tobytes(), width=320, height=240, kind="disparity", accuracy="relative", **{
        "from": "stream", "dt_ms": 41.5, "calibration": None, "zoom": None}))["image_id"]
    path, info = library.photo_extra(i, "depth")
    assert info["valid"] == 1 and info["from"] == "stream" and info["dt_ms"] == 41.5 and "zoom" not in info
    assert (photo_extras.load(path, info) == -0.5).all()


def test_the_largest_one_fits(send):
    image = send(depth(np.ones((1024, 1024), "<f2").tobytes(), width=1024, height=1024), data=photo((500, 500)))
    assert image["has_depth"]


def test_a_photo_stored_sideways_with_its_tag(library, send):
    """The photo's tag says 6: stored 400 x 300, upright 300 x 400. The map comes upright."""
    exif, out = Image.Exif(), io.BytesIO()
    exif[0x0112] = 6
    product_photo((400, 300)).save(out, "JPEG", exif=exif)
    upright = depth(points(size=(48, 64)).tobytes(), width=48, height=64, applied_orientation=6)
    assert send(upright, data=out.getvalue())["has_depth"]
    assert send(depth(applied_orientation=6), data=out.getvalue())["depth_error"]


def test_nothing_else_that_was_sent_is_kept(library, send):
    i = send(depth(place="at home"))["image_id"]
    assert "home" not in str(library.photo_extra(i, "depth"))


def test_several_photos_at_once_get_none(client, library):
    res = client.post("/api/upload", files=[("files", ("a.png", photo())), ("files", ("b.png", photo())),
                                            ("depth", ("d", points().tobytes()))], data=depth()["data"])
    images = res.json()["images"]
    assert len(images) == 2 and all(i["depth_error"] and not i["has_depth"] for i in images)
    assert kept_files(library) == []


def test_sent_twice_keeps_the_first(library, send):
    first = send(depth(), client_id="one")
    again = send(depth(points(near=0.75).tobytes()), client_id="one")
    assert again["existing"] and again["image_id"] == first["image_id"] and again["has_depth"]
    assert near(library, first["image_id"]) == 0.5 and len(kept_files(library)) == 1


def test_retake_and_undo(client, library, send, retake, status):
    i = send(depth())["image_id"]
    cut_out(client, library, i)
    before, files = counted(library, i), kept_files(library)
    retake(i, depth(points(near=0.75).tobytes()))
    shown = status(i)
    assert (shown["has_depth"], shown["cutout_depth"]) == (True, {})
    assert near(library, i) == 0.75, "never the old photo's"
    assert len(kept_files(library)) == 2 and set(files) < set(kept_files(library))
    assert counted(library, i) == on_disk(library, i)

    assert client.post(f"/api/images/{i}/replace/undo", json={"base_revision": 0}).status_code == 200
    shown = status(i)
    assert (shown["has_depth"], shown["cutout_depth"]) == (True, {"1": "not_used"})
    assert near(library, i) == 0.5 and kept_files(library) == files, "the retake's is deleted"
    assert counted(library, i) == before


def test_a_retake_without_one_has_none_and_says_what_was_wrong(client, library, send, retake, status):
    i = send(depth())["image_id"]
    assert "depth_error" not in retake(i)
    assert not status(i)["has_depth"] and library.photo_extra(i, "depth") is None
    answer = retake(i, BAD_DEPTH["short"], size=(330, 240))
    assert answer["depth_error"]["code"] == "invalid_depth"
    assert kept_files(library) == [], "a second retake ends the first one's Undo"


def test_a_retake_that_fails_changes_nothing(client, library, send, monkeypatch):
    i = send(depth())["image_id"]
    files, before = kept_files(library), counted(library, i)

    def broken(*args):
        raise RuntimeError("full")

    monkeypatch.setattr(library, "_drop_replaced", broken)  # the last step
    prepared = batch_work.prepare_upload(photo((320, 240)))
    extra = photo_extras.Extra("depth", points(near=0.75).tobytes(), {**DEPTH_INFO, "valid": 1.0})
    owner = library._one("SELECT b.owner FROM batches b JOIN photos p ON p.batch_id = b.id WHERE p.id = ?", i)["owner"]
    with pytest.raises(RuntimeError):
        library.replace_photo(owner, i, 5, prepared, 0, extras=[extra])
    assert kept_files(library) == files and near(library, i) == 0.5 and counted(library, i) == before


def test_the_old_one_goes_when_the_undo_time_is_over(library, send, retake, monkeypatch):
    i = send(depth())["image_id"]
    monkeypatch.setattr(library_module, "REPLACED_KEPT", -1)
    retake(i, depth(points(near=0.75).tobytes()))
    assert len(kept_files(library)) == 2
    library.cleanup_expired()
    assert len(kept_files(library)) == 1 and near(library, i) == 0.75
    assert counted(library, i) == on_disk(library, i)


@pytest.mark.parametrize("how", ["photo", "with its kept one", "expired"])
def test_deleted_with_the_photo(client, library, send, retake, monkeypatch, how):
    i = send(depth())["image_id"]
    if how == "with its kept one":
        retake(i, depth())
        assert len(kept_files(library)) == 2
    if how == "expired":
        monkeypatch.setattr(library_module, "SINGLE_RETENTION", -1)
    else:
        assert client.delete(f"/api/images/{i}").status_code == 200
    library.cleanup_expired()
    assert library._one("SELECT 1 FROM photos WHERE id = ?", i) is None
    assert kept_files(library) == [] and not library._all("SELECT * FROM photo_extras")


def test_a_photo_retaken_by_an_older_version_does_not_use_it(library, send, retake, status):
    i = send(depth())["image_id"]
    with library._tx() as db:  # it knows nothing of the table
        db.execute("UPDATE photos SET upload_bytes = upload_bytes + 1, width = 320, height = 240 WHERE id = ?", (i,))
    assert not status(i)["has_depth"] and library.photo_extra(i, "depth") is None
    retake(i)
    assert kept_files(library) == []


def test_it_moves_with_the_photo(client, library, send):
    i, other = send(depth())["image_id"], send()["image_id"]
    owner = library._one("SELECT owner FROM batches LIMIT 1")["owner"]
    target = library._one("SELECT b.id, b.item_revision FROM batches b JOIN photos p ON p.batch_id = b.id WHERE p.id = ?", other)
    library.move_photos(owner, target["id"], [i], target["item_revision"])
    assert near(library, i) == 0.5
    assert library.photo_extra(i, "depth")[0].parent.name == target["id"]


def test_a_full_disk_costs_only_the_map(library, send, monkeypatch):
    put = library._put

    def full(folder, name, data):
        if name.endswith("-depth.bin"):
            raise OSError("no space")
        put(folder, name, data)

    monkeypatch.setattr(library, "_put", full)
    image = send(depth())
    assert not image["has_depth"]
    assert counted(library, image["image_id"]) == on_disk(library, image["image_id"])


def test_no_address_and_no_file_gives_it_out(client, library, send):
    """Every address that hands out a file of the photo, a batch's ZIP, and the log."""
    i = send(depth())["image_id"]
    cut_out(client, library, i)
    secret = points().tobytes()[:400]
    asked = [{}, {"version": "nobg"}, {"revision": 1}, *({"size": s} for s in ("thumb", "medium", "preview"))]
    for params in asked:
        res = client.get(f"/api/images/{i}", params=params)
        assert res.status_code == 200 and secret not in res.content, params
    for kind in ("depth", "depth.bin"):
        assert client.get(f"/api/images/{i}", params={"version": kind}).status_code in (404, 422)
    for name in kept_files(library):
        assert client.get(f"/api/images/{name}").status_code == 404
    listed = client.get("/api/images").text
    assert "calibration" not in listed and "-depth.bin" not in listed and "LiDAR" not in listed


def test_not_in_a_batch_zip(client, library):
    batch = client.post("/api/batches", json={"marketplaces": ["ebay"]}).json()["id"]
    p = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", photo())},
                    data={"client_key": "a"}).json()["id"]
    res = client.post(f"/api/batches/{batch}/photos/{p}/replace", files={"file": ("b.png", photo((320, 240))),
                      **depth()["files"]}, data={"base_revision": "0", **depth()["data"]})
    assert res.status_code == 200, res.text
    while batch_work.process_next_photo(library):
        pass
    (shown,) = client.get(f"/api/batches/{batch}").json()["photos"]
    assert shown["has_depth"] and set(shown["cutout_depth"].values()) == {"not_used"}
    res = client.post(f"/api/batches/{batch}/exports", json={"marketplaces": ["ebay"]})
    assert res.status_code < 300, res.text
    assert batch_work.build_next_export(library)
    (made,) = library.root.rglob("export-*.zip")
    with zipfile.ZipFile(made) as zf:
        assert len(zf.namelist()) == 1 and zf.namelist()[0].endswith((".jpg", ".png"))
        assert points().tobytes()[:400] not in zf.read(zf.namelist()[0])


def test_not_copied_into_a_collage(client, library, send, retake):
    i = send(depth())["image_id"]
    cut_out(client, library, i)
    collage = client.post("/api/collages", json={"state": state(i, cutouts={i: 1})}).json()["id"]
    retake(i, depth())  # which copies and keeps more files there
    names = [p.name for p in (library.root / collage).iterdir()]
    assert names and not [n for n in names if "depth" in n]


def test_the_table_only_adds(tmp_path):
    """An older version opens the library as before, and deletes these rows with the photo."""
    lib = library_module.Library(tmp_path / "library")
    assert library_module.SCHEMA_VERSION == 9
    assert [(f["table"], f["on_delete"]) for f in lib._all("PRAGMA foreign_key_list(photo_extras)")] == [("photos", "CASCADE")]
    lib.close()
