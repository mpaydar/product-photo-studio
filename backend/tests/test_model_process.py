import os
import signal
import sys
import threading
import time

import numpy as np
import pytest

from backend.errors import ApiError
from backend.services import batch_work, model_process
from backend.services.model_process import LowMemory, ModelFailed, ModelProcess

from .conftest import png, product_photo
from .test_safety import assert_error

STUB = """
import sys, time
import numpy as np
from backend.errors import ApiError
from backend.services.model_worker import serve

def run(op, params, arrays):
    print("noise on stdout")
    if op == "slow" or params.get("model") and arrays[0][0, 0, 0] == 77:
        time.sleep(30)
    if op == "error":
        raise ValueError("boom")
    if op == "api":
        raise ApiError(501, "not_installed", "Not here.")
    return arrays[0][..., 0]

serve(run)
"""


@pytest.fixture
def process(monkeypatch):
    monkeypatch.setattr(model_process, "MIN_MEMORY_MB", 0)
    p = ModelProcess([sys.executable, "-c", STUB])
    yield p
    p.stop()


IMAGE = np.arange(24, dtype=np.uint8).reshape(2, 4, 3)


def start(fn):
    """Run in a thread; returns a function that waits for its result or exception."""
    out = []

    def target():
        try:
            out.append(fn())
        except Exception as exc:
            out.append(exc)

    thread = threading.Thread(target=target)
    thread.start()

    def result():
        thread.join(15)
        return out[0]
    return result


def wait_for(condition):
    deadline = time.time() + 15
    while not condition():
        assert time.time() < deadline
        time.sleep(0.02)


def test_runs_and_reuses_one_process(process):
    assert (process.run("ok", {}, IMAGE) == IMAGE[..., 0]).all()
    pid = process.pid
    with pytest.raises(ModelFailed):
        process.run("error", {}, IMAGE)
    with pytest.raises(ApiError) as exc:
        process.run("api", {}, IMAGE)
    assert (exc.value.status_code, exc.value.code) == (501, "not_installed")
    process.run("ok", {}, IMAGE)
    assert process.pid == pid


@pytest.mark.skipif(sys.platform != "linux", reason="Linux only")
def test_each_run_logs_its_time_and_memory(process, caplog):
    caplog.set_level("INFO")
    process.run("ok", {}, IMAGE)
    ended = [r.getMessage() for r in caplog.records if "Model run ended" in r.getMessage()]
    assert len(ended) == 1 and "(ok) after" in ended[0] and " MB available" in ended[0]
    assert int(ended[0].split("held at most ")[1].split()[0]) > 0


@pytest.mark.skipif(sys.platform != "linux", reason="Linux only")
def test_the_kernel_would_stop_the_model_first(process):
    process.run("ok", {}, IMAGE)
    with open(f"/proc/{process.pid}/oom_score_adj") as f:
        assert f.read().strip() == "1000"


def test_killed_during_a_run_fails_that_run_only(process):
    process.run("ok", {}, IMAGE)
    pid = process.pid
    result = start(lambda: process.run("slow", {}, IMAGE))
    time.sleep(0.2)
    os.kill(pid, signal.SIGKILL)
    assert isinstance(result(), ModelFailed)
    assert (process.run("ok", {}, IMAGE) == IMAGE[..., 0]).all()
    assert process.pid != pid


def test_timeout_stops_the_run(process, monkeypatch):
    process.run("ok", {}, IMAGE)
    monkeypatch.setattr(model_process, "TIMEOUT_SECONDS", 0.2)
    with pytest.raises(ModelFailed) as exc:
        process.run("slow", {}, IMAGE)
    assert exc.value.code == "processing_timeout" and process.pid is None


def test_stops_when_idle(process, monkeypatch):
    monkeypatch.setattr(model_process, "IDLE_SECONDS", 0.1)
    process.run("ok", {}, IMAGE)
    wait_for(lambda: process.pid is None)
    process.run("ok", {}, IMAGE)


def test_does_not_start_without_enough_memory(process, monkeypatch):
    monkeypatch.setattr(model_process, "MIN_MEMORY_MB", 10**9)
    with pytest.raises(LowMemory):
        process.run("ok", {}, IMAGE)
    assert process.pid is None


def test_photo_is_retried_after_the_model_is_killed(client, library, process, monkeypatch):
    monkeypatch.setattr(model_process, "models", process)
    batch = client.post("/api/batches", json={}).json()["id"]
    slow = product_photo()
    slow.putpixel((0, 0), (77, 0, 0))  # the stub hangs on this one
    for key, img in (("slow", slow), ("ok", product_photo())):
        client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(img))}, data={"client_key": key})

    def state():
        return [p["state"] for p in client.get(f"/api/batches/{batch}").json()["photos"]]

    for expected in (["waiting", "waiting"], ["failed", "done"]):
        result = start(lambda: batch_work.process_next_photo(library))
        wait_for(lambda: process.pid is not None and state()[0] == "working")
        time.sleep(0.1)
        assert client.get("/api/health").status_code == 200
        os.kill(process.pid, signal.SIGKILL)
        assert result() is True
        if expected[1] == "waiting":
            assert state() == expected
            batch_work.process_next_photo(library)  # the other photo goes first
    assert state() == ["failed", "done"]
    photo = client.get(f"/api/batches/{batch}").json()["photos"][0]
    assert photo["error"]["retryable"] is True


def test_batch_waits_for_memory_and_says_why(client, library, process, monkeypatch):
    monkeypatch.setattr(model_process, "models", process)
    monkeypatch.setattr(model_process, "MIN_MEMORY_MB", 10**9)
    batch = client.post("/api/batches", json={}).json()["id"]
    client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))}, data={"client_key": "a"})
    assert batch_work.process_next_photo(library) is False
    body = client.get(f"/api/batches/{batch}").json()
    assert body["waiting_reason"] == "low_memory" and body["counts"]["waiting"] == 1
    # Memory disappears between the check and the run: not counted as an attempt
    monkeypatch.setattr(process, "has_memory", iter([True, False]).__next__)
    assert batch_work.process_next_photo(library) is False
    row = library._one("SELECT state, attempts FROM photos")
    assert (row["state"], row["attempts"]) == ("waiting", 0)
    monkeypatch.setattr(process, "has_memory", lambda: True)
    assert batch_work.process_next_photo(library) is True
    body = client.get(f"/api/batches/{batch}").json()
    assert body["waiting_reason"] is None and body["counts"]["done"] == 1


def test_single_photo_reports_low_memory(client, upload, process, monkeypatch):
    monkeypatch.setattr(model_process, "models", process)
    monkeypatch.setattr(model_process, "MIN_MEMORY_MB", 10**9)
    monkeypatch.setattr(model_process, "MEMORY_WAIT_SECONDS", 0)
    res = client.post("/api/remove-bg", json={"image_id": upload(png(product_photo()))})
    assert_error(res, 503, "low_memory")
    assert res.headers["retry-after"] == "60"


def test_single_photo_waits_for_memory(client, upload, process, monkeypatch):
    monkeypatch.setattr(model_process, "models", process)
    monkeypatch.setattr(model_process, "MIN_MEMORY_MB", 10**9)
    i = upload(png(product_photo()))

    def entry():
        return client.get("/api/images").json()["images"][0]

    result = start(lambda: client.post("/api/remove-bg", json={"image_id": i}))
    wait_for(lambda: entry()["waiting_reason"] == "low_memory")
    assert entry()["processing"] is True and process.pid is None
    # A phone that lost its connection asks again: nothing is started twice
    assert_error(client.post("/api/remove-bg", json={"image_id": i}), 409, "already_processing")
    assert entry()["processing"] is True and entry()["waiting_reason"] == "low_memory"
    monkeypatch.setattr(model_process, "MIN_MEMORY_MB", 0)
    assert result().status_code == 200
    assert (entry()["processing"], entry()["waiting_reason"], entry()["error"]) == (False, None, None)


def test_shutdown_does_not_wait_for_memory(process, monkeypatch):
    monkeypatch.setattr(model_process, "MIN_MEMORY_MB", 10**9)
    result = start(process.wait_for_memory)
    started = time.time()
    process.stop()
    assert result() is None and time.time() - started < 5


def test_only_the_measured_model_file_is_loaded(tmp_path, monkeypatch):
    from backend.services import bg_removal

    wrong = tmp_path / "model.onnx"
    wrong.write_bytes(b"not the model")
    for path in (wrong, tmp_path / "missing.onnx"):
        with pytest.raises(ApiError) as exc:
            bg_removal._checked(path)
        assert exc.value.code == "model_unavailable"
    monkeypatch.setattr(bg_removal, "LITE_SHA256", __import__("hashlib").sha256(b"not the model").hexdigest())
    assert bg_removal._checked(wrong) == str(wrong)


def test_a_wrong_model_file_fails_the_photo_at_once_with_a_clear_error(client, library, upload, monkeypatch):
    from backend.services import batch_work, bg_removal

    def wrong_file(*args, **kwargs):
        raise ApiError(503, "model_unavailable", bg_removal.MODEL_UNAVAILABLE)

    monkeypatch.setattr(batch_work, "remove_background", wrong_file)
    photo = f"/api/images/{upload(png(product_photo()))}"
    client.post(f"{photo}/cutout")
    assert batch_work.process_next_photo(library) is True
    assert batch_work.process_next_photo(library) is False, "not tried again by itself"
    body = client.get(f"{photo}/status").json()
    assert body["processing"] is False
    assert body["error"] == {"code": "model_unavailable", "retryable": True,
                             "message": "Background removal isn't set up correctly on this computer."}
