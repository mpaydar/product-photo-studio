"""A batch photo's edges and PNG are finished on their own thread while the next photo is in the model: the same
bytes, one photo being finished at a time, and a seller's own photo still goes first."""
import threading

import pytest

from backend.services import batch_work, bg_removal

from .conftest import png, product_photo
from .test_batches import add, batch, run_all  # noqa: F401


@pytest.fixture
def overlap(monkeypatch):
    monkeypatch.setattr(batch_work, "OVERLAP", True)
    yield
    batch_work.wait_finished()


def test_the_same_bytes(client, library, batch, add, overlap, tmp_path):  # noqa: F811
    photos = [add(batch, f"k{i}", png(product_photo((200 + 40 * i, 150)))).json()["id"] for i in range(3)]
    run_all(library)  # the last call finds nothing to claim and waits for the last photo
    for photo in photos:
        base = f"/api/batches/{batch}/photos/{photo}"
        original = tmp_path / f"{photo}.png"
        original.write_bytes(client.get(f"{base}/original").content)
        assert client.get(f"{base}/cutout").content == bg_removal.remove_background(original)


def test_the_next_photo_is_in_the_model_while_one_is_finished(client, library, batch, add, overlap, monkeypatch):  # noqa: F811
    for i in range(2):
        add(batch, f"k{i}")
    release, finishing = threading.Event(), threading.Event()
    predicted, real_finish, real_predict = [], bg_removal.finish, bg_removal.predict

    def slow_finish(p, bgcolor=None):
        finishing.set()
        assert release.wait(10)
        return real_finish(p, bgcolor)

    def predict(path, model=bg_removal.DEFAULT_MODEL):
        predicted.append(finishing.is_set())
        return real_predict(path, model)

    monkeypatch.setattr(bg_removal, "finish", slow_finish)
    monkeypatch.setattr(bg_removal, "predict", predict)
    assert batch_work.process_next_photo(library)  # returns with the first being finished
    assert finishing.wait(10)
    second = threading.Thread(target=batch_work.process_next_photo, args=(library,))
    second.start()
    second.join(2)
    assert predicted == [False, True], "the second photo's model ran while the first was being finished"
    assert second.is_alive(), "and it waits for the first before its own finish: one at a time"
    release.set()
    second.join(10)
    run_all(library)
    body = client.get(f"/api/batches/{batch}").json()
    assert [p["state"] for p in body["photos"]] == ["done", "done"]


def test_a_sellers_own_photo_still_goes_first(client, library, batch, add, upload, overlap):  # noqa: F811
    for i in range(3):
        add(batch, f"k{i}")
    assert batch_work.process_next_photo(library)  # a batch photo: in the model, then finished alongside
    single = upload(png(product_photo()))
    assert client.post(f"/api/images/{single}/cutout").status_code in (200, 202)
    assert batch_work.process_next_photo(library)
    batch_work.wait_finished()
    assert client.get(f"/api/images/{single}/status").json()["processing"] is False, "next, ahead of the batch"
    statuses = [p["state"] for p in client.get(f"/api/batches/{batch}").json()["photos"]]
    assert statuses.count("done") == 1


def test_a_failed_finish_fails_only_that_photo(client, library, batch, add, overlap, monkeypatch):  # noqa: F811
    first, second = add(batch, "a").json()["id"], add(batch, "b").json()["id"]
    real_finish, calls = bg_removal.finish, []

    def finish(p, bgcolor=None):
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("boom")
        return real_finish(p, bgcolor)
    monkeypatch.setattr(bg_removal, "finish", finish)
    run_all(library)
    photos = {p["id"]: p["state"] for p in client.get(f"/api/batches/{batch}").json()["photos"]}
    assert photos[second] == "done"
    assert photos[first] in ("done", "failed"), "retried once or failed, never stuck working"
