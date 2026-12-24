"""Only the measured model files are ever loaded, and the start-up log says which are in use."""
import pytest

from backend.errors import ApiError
from backend.services import bg_removal, inpainter


def test_a_different_lama_file_is_refused(monkeypatch, tmp_path):
    other = tmp_path / "big-lama.pt"
    other.write_bytes(b"not the measured weights")
    monkeypatch.setattr(inpainter, "LAMA_FILE", str(other))
    with pytest.raises(ApiError) as caught:
        inpainter.lama_file()
    assert caught.value.code == "model_unavailable"


def test_start_up_names_the_files_in_use(monkeypatch):
    monkeypatch.setattr(bg_removal, "LITE_FILE", None)
    assert "not set" in bg_removal.describe_model() and "production" in bg_removal.describe_model()
    monkeypatch.setattr(bg_removal, "LITE_FILE", "/models/lite.onnx")
    assert "/models/lite.onnx" in bg_removal.describe_model() and bg_removal.LITE_SHA256 in bg_removal.describe_model()
    assert inpainter.LAMA_SHA256 in inpainter.describe_model()


def test_without_the_pinned_file_nothing_is_loaded_or_downloaded(monkeypatch):
    import sys
    asked = []
    monkeypatch.setattr(bg_removal, "UNPINNED_FOR_TESTS", False)
    monkeypatch.setattr(bg_removal, "LITE_FILE", None)
    monkeypatch.setattr(sys.modules["rembg"], "new_session", lambda name, **kwargs: asked.append(name))
    assert "STUDIO_MODEL_FILE is not set" in bg_removal.model_problem()
    with pytest.raises(ApiError) as caught:
        bg_removal.get_session(bg_removal.DEFAULT_MODEL)
    assert caught.value.code == "model_unavailable" and asked == [], "never rembg's own download instead"


def test_a_different_lite_file_is_a_problem_and_checked_once(monkeypatch, tmp_path):
    import hashlib
    other = tmp_path / "lite.onnx"
    other.write_bytes(b"not the measured weights")
    monkeypatch.setattr(bg_removal, "UNPINNED_FOR_TESTS", False)
    monkeypatch.setattr(bg_removal, "LITE_FILE", str(other))
    monkeypatch.setattr(bg_removal, "_problem_for", None)
    assert "is not the pinned" in bg_removal.model_problem()
    missing = tmp_path / "gone.onnx"
    monkeypatch.setattr(bg_removal, "LITE_FILE", str(missing))
    assert "does not exist" in bg_removal.model_problem()
    monkeypatch.setattr(bg_removal, "LITE_FILE", str(other))
    monkeypatch.setattr(bg_removal, "LITE_SHA256", hashlib.sha256(other.read_bytes()).hexdigest())
    monkeypatch.setattr(bg_removal, "_problem_for", None)
    hashed = []
    real = bg_removal._checked
    monkeypatch.setattr(bg_removal, "_checked", lambda path, expected="": hashed.append(path) or real(path, expected))
    assert bg_removal.model_problem() is None and bg_removal.model_problem() is None
    assert len(hashed) == 1, "hashed once while the file is unchanged"


def test_fake_models_need_no_file(monkeypatch):
    monkeypatch.setattr(bg_removal, "UNPINNED_FOR_TESTS", False)
    monkeypatch.setattr(bg_removal, "LITE_FILE", None)
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    assert bg_removal.model_problem() is None
