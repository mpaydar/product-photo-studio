"""Where retakes (pictures_gone, picture_changed) and moves between items (holds, the file journal) meet."""
import os
import time

import pytest

from backend.services import edge_jobs
from backend.services import library as library_module
from backend.services.library import Library

from .conftest import png, product_photo
from .test_edge_brush import SIZE, TOP, finished, grown
from .test_item_moves import move
from .test_replace import _replace
from .test_studio_items import item, items_on, new_item, run  # noqa: F401 (items_on: autouse)
from .test_taps import ready

CROP = {"x": 0, "y": 0, "width": 10, "height": 10}


def cutout_of(client, photo_id):
    return client.get(f"/api/images/{photo_id}/status").json()["version_revisions"].get("nobg")


def retake(client, photo_id):
    res = _replace(client, photo_id, 0)
    assert res.status_code == 200, res.text
    return res.json()


def undo(client, photo_id):
    res = client.post(f"/api/images/{photo_id}/replace/undo", json={"base_revision": 0})
    assert res.status_code == 200, res.text


def test_an_edit_refused_after_a_retake_lets_go_of_its_photo(client, library, monkeypatch):
    """common.save_edit: the picture is checked and the hold released, also when the save is refused."""
    _, (_, photo) = new_item(client, 2)
    b, _ = new_item(client, 1)
    run(library)
    real, held = library.save_revision, []

    def retaken_meanwhile(*args, **kwargs):
        held.append(library._held({photo}))
        retake(client, photo)
        return real(*args, **kwargs)

    monkeypatch.setattr(library, "save_revision", retaken_meanwhile)
    res = client.post("/api/crop", json={"image_id": photo, **CROP})
    assert (res.status_code, res.json()["error"]["code"]) == (409, "picture_changed"), res.text
    assert held == [True], "held while it was worked on"
    assert not library._held({photo})
    assert "cropped" not in client.get(f"/api/images/{photo}/status").json()["versions"]


def test_an_edit_that_cannot_start_lets_go_of_its_photo(client, library, monkeypatch):
    """common.save_edit: reading the picture comes after the hold, so its failure must release it too."""
    _, (photo,) = new_item(client, 1)
    run(library)

    def broken(_):
        raise library_module.ApiError(404, "not_found", "Image not found.")

    monkeypatch.setattr(library, "picture", broken)
    assert client.post("/api/crop", json={"image_id": photo, **CROP}).status_code == 404
    assert not library._held({photo})


def test_a_retaken_photo_moves_and_its_undo_works_there(client, library):
    """Its number and hidden cutouts go with it: the old cutout never stands for the new picture in the new item."""
    _, (_, photo) = new_item(client, 2)
    b, _ = new_item(client, 1)
    run(library)
    client.post(f"/api/images/{photo}/cutout")
    run(library)
    first = cutout_of(client, photo)
    assert first
    retake(client, photo)
    retaken = library.picture(photo)
    assert retaken > 0
    assert cutout_of(client, photo) is None
    res = move(client, b, [photo])
    assert res.status_code == 200, res.text
    assert library.picture(photo) == retaken and cutout_of(client, photo) is None
    undo(client, photo)
    assert library.picture(photo) == 0 and cutout_of(client, photo) == first
    assert client.get(f"/api/images/{photo}", params={"version": "nobg"}).status_code == 200, "its file came along"


def test_a_retaken_main_photo_after_a_move_is_cut_out_again(client, library):
    """_cut_main asks for a cutout of the picture shown now, not of the one before the retake."""
    a, (main, second) = new_item(client, 2)
    b, _ = new_item(client, 1)
    run(library)
    client.post(f"/api/images/{second}/cutout")
    run(library)
    first = cutout_of(client, second)
    retake(client, second)
    assert move(client, b, [main]).status_code == 200  # the retaken one is the main photo now
    run(library)
    assert cutout_of(client, second) > first


def test_starting_undoes_a_half_move_and_marks_old_retakes(client, library, monkeypatch):
    """Library.__init__: both start steps run on a library left by the version before, killed in the middle of a move."""
    a, (_, photo) = new_item(client, 2)
    b, _ = new_item(client, 1)
    run(library)
    client.post(f"/api/images/{photo}/cutout")
    run(library)
    retake(client, photo)
    with library._tx() as db:
        db.execute("DELETE FROM pictures_gone")  # as the version before left it
    files = sorted(p.name for p in (library.root / a).glob(f"{photo}*"))
    real, calls = os.rename, []

    class Crash(BaseException):
        pass

    def crashing(src, dst):
        calls.append(src)
        if len(calls) == 3:
            raise Crash()
        real(src, dst)

    monkeypatch.setattr(library_module.os, "rename", crashing)
    monkeypatch.setattr(library, "_put_back", lambda done: None)
    with pytest.raises(Crash):
        library.move_photos("local", b, [photo], item(client, b)["revision"])
    monkeypatch.setattr(library_module.os, "rename", real)
    library.close()
    reopened = Library(library.root)
    try:
        assert sorted(p.name for p in (reopened.root / a).glob(f"{photo}*")) == files
        assert reopened._one("SELECT COUNT(*) n FROM file_moves")["n"] == 0
        assert reopened.picture(photo) > 0 and not reopened.has_cutout(photo)
    finally:
        reopened.close()


def cut_out_then_retaken(client, upload, library, monkeypatch, size):
    """A photo with its cutout, retaken just before the next cutout of it is saved."""
    photo = upload(png(product_photo(size)))
    client.post(f"/api/images/{photo}/cutout")
    run(library)
    first = cutout_of(client, photo)
    assert first
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    real, held = library.save_revision, []

    def retaken_meanwhile(*args, **kwargs):
        held.append(library._held({photo}))
        retake(client, photo)
        return real(*args, **kwargs)

    monkeypatch.setattr(library, "save_revision", retaken_meanwhile)
    return photo, first, held


def test_a_tap_refused_after_a_retake_lets_go_of_its_photo(client, upload, library, monkeypatch):
    photo, first, held = cut_out_then_retaken(client, upload, library, monkeypatch, (200, 200))
    url = f"/api/images/{photo}"
    ready(client, url)
    tap = client.post(f"{url}/select", json={"revision": first, "points": [[0.15, 0.15]], "action": "keep"}).json()
    res = client.post(f"{url}/select/apply", json={"selection_id": tap["selection_id"], "area": 0})
    assert (res.status_code, res.json()["error"]["code"]) == (409, "picture_changed"), res.text
    assert held == [True] and not library._held({photo})
    assert cutout_of(client, photo) is None, "nothing made from the old picture stands for the new one"


def test_an_edge_job_refused_after_a_retake_lets_go_of_its_photo(client, upload, library, monkeypatch):
    photo, first, held = cut_out_then_retaken(client, upload, library, monkeypatch, (SIZE, SIZE))
    monkeypatch.setattr(edge_jobs, "_predict", grown)
    url = f"/api/images/{photo}"
    res = client.post(f"{url}/edge", json={"revision": first, "strokes": [TOP]})
    assert res.status_code == 202, res.text
    body = finished(client, url, res.json()["job_id"])
    assert (body["state"], body["error"]) == ("failed", "picture_changed"), body
    for _ in range(100):  # released right after the job says so
        if not library._held({photo}):
            break
        time.sleep(0.01)
    assert held == [True] and not library._held({photo})
    assert cutout_of(client, photo) is None


def test_the_answer_moves_with_its_photo(client, library):
    """Moved to another item, a photo keeps its answer; an answer about the picture before a retake is refused there."""
    _, (_, photo) = new_item(client, 2)
    b, _ = new_item(client, 1)
    client.post(f"/api/images/{photo}/cutout")
    run(library)
    url = f"/api/images/{photo}"
    cutout = client.get(f"{url}/status").json()["version_revisions"]["nobg"]
    assert client.put(f"{url}/item-check", json={"answer": "yes", "cutout_revision": cutout}).status_code == 200
    assert move(client, b, [photo]).status_code == 200
    assert client.get(f"{url}/status").json()["item_check"] == "yes"
    retake(client, photo)
    assert client.get(f"{url}/status").json()["item_check"] == "pending"
    late = client.put(f"{url}/item-check", json={"answer": "yes", "cutout_revision": cutout})
    assert (late.status_code, late.json()["error"]["code"]) == (409, "cutout_changed")
