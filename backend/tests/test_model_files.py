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
