import io
import sys
import types

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

RED = (200, 30, 30)
BLUE = (20, 40, 220)


def png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def product_photo(size=(200, 200)) -> Image.Image:
    """A red product filling the middle half of a blue background."""
    w, h = size
    img = Image.new("RGB", size, BLUE)
    img.paste(RED, (w // 4, h // 4, w - w // 4, h - h // 4))
    return img


@pytest.fixture(autouse=True)
def fake_models(request, monkeypatch):
    """Replace the ML libraries. The fake background mask keeps the middle half of the image."""
    monkeypatch.delenv("STUDIO_FAKE_MODELS", raising=False)
    if request.node.get_closest_marker("model"):
        return

    def remove(img, session=None, **kwargs):
        w, h = img.size
        mask = Image.new("L", img.size, 0)
        mask.paste(255, (w // 4, h // 4, w - w // 4, h - h // 4))
        return mask

    rembg = types.ModuleType("rembg")
    rembg.remove = remove
    rembg.new_session = lambda name, **kwargs: name
    monkeypatch.setitem(sys.modules, "rembg", rembg)
    ort = types.ModuleType("onnxruntime")
    ort.SessionOptions = types.SimpleNamespace
    monkeypatch.setitem(sys.modules, "onnxruntime", ort)

    from backend.services import bg_removal, detector, model_process, model_worker, tap_model, text_read

    # On a machine with real models set up (STUDIO_MODEL_FILE and the others), tests still use the fakes
    monkeypatch.setattr(bg_removal, "LITE_FILE", None)
    monkeypatch.setattr(bg_removal, "UNPINNED_FOR_TESTS", True)  # the fake rembg above, without the pinned file
    if not request.node.get_closest_marker("detector"):  # those use the real detector, with fake cutouts
        monkeypatch.setattr(detector, "DETECTOR_FILE", "")
    monkeypatch.setattr(tap_model, "TAP_DIR", "")
    monkeypatch.setattr(text_read, "OCR_DIR", None)
    from backend.services import activity

    monkeypatch.setattr(activity, "_last", -1e9)  # no seller active when a test starts
    monkeypatch.setattr(bg_removal, "_sessions", {})
    monkeypatch.setattr(model_process.models, "run", lambda op, params, *arrays, **_: model_worker.execute(op, params, arrays))
    monkeypatch.setattr(model_process.models, "has_memory", lambda model="cutout": True)
    monkeypatch.setattr(model_process.models, "has_box_memory", lambda needed: True)
    from backend.services import batch_work

    monkeypatch.setattr(batch_work, "OVERLAP", False)  # a photo is saved when process_next_photo returns


@pytest.fixture(autouse=True)
def delete_at_once(monkeypatch):
    """Deleting is immediate in tests, as it was before undo; test_undo_delete sets the real window."""
    from backend.services import library as library_module

    monkeypatch.setattr(library_module, "UNDO_DELETE_SECONDS", 0)


@pytest.fixture(autouse=True)
def roomy_disk(monkeypatch):
    """Tests never depend on the machine's free space: /tmp is often a small memory disk. The test that
    checks the free-space refusal sets its own limit."""
    from backend.services import library as library_module

    monkeypatch.setattr(library_module, "MIN_FREE_BYTES", 0)


@pytest.fixture
def library(tmp_path_factory, monkeypatch):
    from backend.services import library as module

    lib = module.Library(tmp_path_factory.mktemp("library"))
    monkeypatch.setattr(module, "_library", lib)
    yield lib
    lib.close()


@pytest.fixture
def client(tmp_path, monkeypatch, library):
    from backend.app import app
    from backend.services import image_store

    monkeypatch.setattr(image_store, "UPLOAD_DIR", tmp_path)
    return TestClient(app)


@pytest.fixture
def upload(client):
    def _upload(data: bytes, filename: str = "photo.png") -> str:
        res = client.post("/api/upload", files={"files": (filename, data)})
        assert res.status_code == 200
        return res.json()["images"][0]["image_id"]

    return _upload


@pytest.fixture
def fetch(client):
    def _fetch(image_id: str, version: str | None = None) -> Image.Image:
        res = client.get(f"/api/images/{image_id}", params={"version": version} if version else {})
        assert res.status_code == 200
        return Image.open(io.BytesIO(res.content))

    return _fetch


def pixels(img: Image.Image) -> np.ndarray:
    return np.array(img)
