"""Edge brush: bands the seller paints are refined as a job, saved as a new cutout like a tap's.
The model is a stand-in here; band_refine's own tests (test_band_refine.py) cover the method."""
import threading
import io
import time

import cv2
import numpy as np
import pytest
from PIL import Image

from backend.services import batch_work, band_refine, edge_jobs, model_process

from .conftest import png, product_photo
from .test_safety import assert_error

SIZE = 800  # the red item fills 200..600; a 48 px band at 1600 is 24 px here


def grown(crop: np.ndarray) -> np.ndarray:
    """A stand-in model that finds the item 5 px larger than the first cutout did."""
    red = ((crop[..., 0] > 150) & (crop[..., 2] < 100)).astype(np.uint8)
    return cv2.dilate(red, np.ones((11, 11), np.uint8)) * 255


@pytest.fixture
def photo(client, upload, library, monkeypatch):
    image_id = upload(png(product_photo((SIZE, SIZE))))
    client.post(f"/api/images/{image_id}/cutout")
    assert batch_work.process_next_photo(library)
    monkeypatch.setattr(edge_jobs, "_predict", grown)
    return image_id


def revision(client, image_id):
    return client.get(f"/api/images/{image_id}/status").json()["version_revisions"]["nobg"]


def alpha(client, image_id, number=None):
    params = {"version": "nobg", **({"revision": number} if number else {})}
    res = client.get(f"/api/images/{image_id}", params=params)
    return np.array(Image.open(io.BytesIO(res.content)).getchannel("A"))


def finished(client, url, job_id):
    for _ in range(500):
        body = client.get(f"{url}/edge/{job_id}").json()
        if body["state"] not in ("queued", "running"):
            return body
        time.sleep(0.01)
    raise AssertionError(body)


TOP = {"points": [[250, 200], [550, 200]], "width": 48}
BOTTOM = {"points": [[250, 600], [550, 600]], "width": 48}


def test_a_band_is_refined_inside_the_band_only_and_saved_as_a_new_cutout(client, photo):
    url = f"/api/images/{photo}"
    first = revision(client, photo)
    before = alpha(client, photo)
    res = client.post(f"{url}/edge", json={"revision": first, "strokes": [TOP]})
    assert res.status_code == 202 and res.json()["state"] in ("queued", "running", "done")
    body = finished(client, url, res.json()["job_id"])
    assert body["state"] == "done" and body["method"] == "refine" and body["base_revision"] == first and 0 < body["changed"] < 0.4
    assert body["box"] == {"x": 238, "y": 188, "width": 325, "height": 25}
    assert revision(client, photo) == body["revision"] != first
    after = alpha(client, photo)
    band = band_refine.band_from_strokes([TOP["points"]], (SIZE, SIZE), 48)
    assert (after[~band] == before[~band]).all(), "nothing outside the band changes"
    assert after[196, 400] > 200 and before[196, 400] == 0, "the item grew inside the band"
    assert after[196, 150] == 0, "but not beyond it"
    assert (alpha(client, photo, first) == before).all(), "the first cutout stays, for undo"
    assert model_process.models.taps_waiting == 0


def test_too_big_a_change_is_not_applied(client, photo, monkeypatch):
    monkeypatch.setattr(edge_jobs, "_predict", lambda crop: np.zeros(crop.shape[:2], np.uint8))
    url = f"/api/images/{photo}"
    first = revision(client, photo)
    body = finished(client, url, client.post(f"{url}/edge", json={"revision": first, "strokes": [TOP]}).json()["job_id"])
    assert body["state"] == "undecided" and body["changed"] > 0.4 and body["revision"] is None
    assert revision(client, photo) == first


def test_without_memory_for_the_model_the_model_free_method_runs(client, photo, monkeypatch):
    def no_memory(*args):
        raise model_process.LowMemory()
    monkeypatch.setattr(band_refine, "refine", no_memory)
    url = f"/api/images/{photo}"
    body = finished(client, url, client.post(f"{url}/edge", json={"revision": revision(client, photo),
                                                                  "strokes": [TOP]}).json()["job_id"])
    assert body["method"] == "quick" and body["state"] in ("done", "undecided")


def test_strokes_sent_while_one_refines_apply_on_top_of_it(client, photo):
    url = f"/api/images/{photo}"
    first = revision(client, photo)
    a = client.post(f"{url}/edge", json={"revision": first, "strokes": [TOP]}).json()["job_id"]
    b = client.post(f"{url}/edge", json={"revision": first, "strokes": [BOTTOM]}).json()["job_id"]
    one, two = finished(client, url, a), finished(client, url, b)
    assert one["state"] == two["state"] == "done" and two["revision"] > one["revision"]
    assert one["base_revision"] == first and two["base_revision"] == one["revision"]
    after = alpha(client, photo)
    assert after[196, 400] > 200 and after[603, 400] > 200, "both edges refined"


def test_a_chain_keeps_every_queued_stroke(client, photo, monkeypatch):
    """B is sent while A runs; C while B runs, after A has ended. C has all three."""
    turn, predict = threading.Semaphore(0), edge_jobs._predict

    def in_turn(*args):
        assert turn.acquire(timeout=30)
        return predict(*args)
    monkeypatch.setattr(edge_jobs, "_predict", in_turn)
    url = f"/api/images/{photo}"
    first = revision(client, photo)

    def send(stroke):
        return client.post(f"{url}/edge", json={"revision": first, "strokes": [stroke]}).json()["job_id"]
    a, b = send(TOP), send(BOTTOM)
    turn.release()
    one = finished(client, url, a)
    c = send(TOP)
    turn.release(8)
    two, three = finished(client, url, b), finished(client, url, c)
    assert one["base_revision"] == first and two["base_revision"] == one["revision"]
    assert three["base_revision"] == two["revision"]


def test_a_queued_stroke_skips_a_refine_that_failed(client, photo, monkeypatch):
    calls, predict = [], edge_jobs._predict
    sent = threading.Event()

    def first_fails(*args):
        calls.append(1)
        if len(calls) == 1:
            assert sent.wait(30)
            raise RuntimeError("the model broke")
        return predict(*args)
    monkeypatch.setattr(edge_jobs, "_predict", first_fails)
    url = f"/api/images/{photo}"
    first = revision(client, photo)
    a, b = (client.post(f"{url}/edge", json={"revision": first, "strokes": [s]}).json()["job_id"] for s in (TOP, BOTTOM))
    sent.set()
    assert finished(client, url, a)["state"] == "failed"
    two = finished(client, url, b)
    assert two["state"] == "done" and two["base_revision"] == first


def test_after_undo_a_refine_starts_from_the_cutout_it_was_sent_with(client, photo):
    url = f"/api/images/{photo}"
    first = revision(client, photo)
    one = finished(client, url, client.post(f"{url}/edge", json={"revision": first, "strokes": [TOP]}).json()["job_id"])
    # Undone in the editor, then the other side is painted on the same first cutout
    two = finished(client, url, client.post(f"{url}/edge", json={"revision": first, "strokes": [BOTTOM]}).json()["job_id"])
    assert one["state"] == two["state"] == "done" and two["base_revision"] == first
    after = alpha(client, photo)
    assert after[196, 400] < 50 and after[603, 400] > 200, "the undone refine stays undone"


def test_batch_photos_too(client, library, monkeypatch):
    monkeypatch.setattr(edge_jobs, "_predict", grown)
    batch = client.post("/api/batches", json={}).json()["id"]
    res = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo((SIZE, SIZE))))},
                      data={"client_key": "a"})
    photo = res.json()["id"]
    while batch_work.process_next_photo(library):
        pass
    url = f"/api/batches/{batch}/photos/{photo}"
    cut = client.get(f"/api/batches/{batch}").json()["photos"][0]["version_revisions"]["nobg"]
    body = finished(client, url, client.post(f"{url}/edge", json={"revision": cut, "strokes": [TOP]}).json()["job_id"])
    assert body["state"] == "done"
    assert client.get(f"/api/batches/{batch}").json()["photos"][0]["version_revisions"]["nobg"] == body["revision"]


def test_wrong_requests(client, photo, upload):
    url = f"/api/images/{photo}"
    first = revision(client, photo)
    outside = {"points": [[-500, -500], [-400, -500]], "width": 48}
    assert_error(client.post(f"{url}/edge", json={"revision": first, "strokes": [outside]}), 422, "invalid_strokes")
    assert_error(client.post(f"{url}/edge", json={"revision": 999, "strokes": [TOP]}), 422, "not_a_cutout")
    assert client.post(f"{url}/edge", json={"revision": first, "strokes": []}).status_code == 422
    assert_error(client.get(f"{url}/edge/nope"), 404, "edge_job_expired")
    job = client.post(f"{url}/edge", json={"revision": first, "strokes": [TOP]}).json()["job_id"]
    other = upload(png(product_photo()))
    assert_error(client.get(f"/api/images/{other}/edge/{job}"), 404, "edge_job_expired")
    finished(client, url, job)


@pytest.mark.model
def test_the_real_model_refines_through_the_model_process(client, upload, library):
    image_id = upload(png(product_photo((SIZE, SIZE))))
    client.post(f"/api/images/{image_id}/cutout")
    assert batch_work.process_next_photo(library)
    url = f"/api/images/{image_id}"
    first = revision(client, image_id)
    body = finished_slowly(client, url, client.post(f"{url}/edge", json={"revision": first, "strokes": [TOP]}).json()["job_id"])
    assert body["state"] in ("done", "undecided") and body["method"] == "refine", body
    assert body["changed"] < 0.4 and body["seconds"] > 0


def finished_slowly(client, url, job_id):
    for _ in range(1200):
        body = client.get(f"{url}/edge/{job_id}").json()
        if body["state"] not in ("queued", "running"):
            return body
        time.sleep(0.1)
    raise AssertionError(body)


def test_an_edge_brush_cutout_names_the_cutout_it_was_made_on(client, photo, library):
    url = f"/api/images/{photo}"
    first = revision(client, photo)
    a = finished(client, url, client.post(f"{url}/edge", json={"revision": first, "strokes": [TOP]}).json()["job_id"])
    b = finished(client, url, client.post(f"{url}/edge", json={"revision": a["revision"],
                                                                "strokes": [BOTTOM]}).json()["job_id"])
    sources = client.get(f"{url}/status").json()["cutout_sources"]
    assert sources[str(first)] == {"source": "model", "based_on": None}
    assert sources[str(a["revision"])] == {"source": "edge_brush", "based_on": first}
    assert sources[str(b["revision"])] == {"source": "edge_brush", "based_on": a["revision"]}, "a chain back to the model"
    # Versions made before sources were kept say nothing
    library._db.execute("DELETE FROM revision_sources WHERE number = ?", (first,))
    assert client.get(f"{url}/status").json()["cutout_sources"][str(first)] == {"source": None, "based_on": None}


def test_a_batch_photo_has_its_cutout_sources_too(client, library):
    batch = client.post("/api/batches", json={}).json()["id"]
    res = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                      data={"client_key": "a"})
    photo = res.json()["id"]
    assert batch_work.process_next_photo(library)
    body = next(p for p in client.get(f"/api/batches/{batch}").json()["photos"] if p["id"] == photo)
    assert list(body["cutout_sources"].values()) == [{"source": "model", "based_on": None}]
