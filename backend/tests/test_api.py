import base64
import io
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageChops

from .conftest import BLUE, RED, pixels, png, product_photo


def near(actual, expected, tol=6):
    return np.abs(np.asarray(actual).astype(int) - np.asarray(expected)).max() <= tol


def mask_b64(size, box):
    mask = Image.new("L", size, 0)
    mask.paste(255, box)
    return base64.b64encode(png(mask)).decode()


@pytest.fixture
def cutout(client, upload):
    image_id = upload(png(product_photo()))
    assert client.post("/api/remove-bg", json={"image_id": image_id}).status_code == 200
    return image_id


# --- removed background must stay removed


def test_cutout_does_not_contain_the_removed_background(cutout, fetch):
    arr = pixels(fetch(cutout, "nobg"))
    assert tuple(arr[5, 5]) == (0, 0, 0, 0)
    assert tuple(arr[100, 100]) == (*RED, 255)


@pytest.mark.parametrize("batch", [False, True])
def test_jpg_export_of_cutout_has_white_background(client, cutout, batch):
    body = {"format": "jpg"}
    if batch:
        import zipfile

        res = client.post("/api/export/batch", json={"image_ids": [cutout], **body})
        data = zipfile.ZipFile(io.BytesIO(res.content)).read("product_1.jpg")
    else:
        data = client.post("/api/export", json={"image_id": cutout, **body}).content
    arr = pixels(Image.open(io.BytesIO(data)))
    assert near(arr[5, 5], (255, 255, 255))
    assert near(arr[100, 100], RED)


@pytest.mark.parametrize("fmt", ["png", "webp"])
def test_transparent_formats_keep_alpha(client, cutout, fmt):
    data = client.post("/api/export", json={"image_id": cutout, "format": fmt}).content
    arr = pixels(Image.open(io.BytesIO(data)).convert("RGBA"))
    assert arr[5, 5, 3] == 0 and arr[100, 100, 3] == 255


def test_background_already_transparent_in_upload_stays_transparent(client, upload, fetch):
    img = product_photo().convert("RGBA")
    img.putpixel((100, 100), (*BLUE, 0))
    image_id = upload(png(img))
    client.post("/api/remove-bg", json={"image_id": image_id})
    assert fetch(image_id, "nobg").getpixel((100, 100)) == (0, 0, 0, 0)


def test_remove_bg_with_background_colour(client, upload, fetch):
    image_id = upload(png(product_photo()))
    client.post("/api/remove-bg", json={"image_id": image_id, "bgcolor": [0, 255, 0, 255]})
    img = fetch(image_id, "nobg").convert("RGB")
    assert img.getpixel((5, 5)) == (0, 255, 0) and img.getpixel((100, 100)) == RED


def test_cutout_keeps_soft_edges_and_solid_interior(client, upload, fetch, monkeypatch):
    def remove(img, session=None, post_process_mask=False, **kwargs):
        mask = Image.new("L", img.size, 3)  # faint background trace
        mask.paste(254, (50, 50, 150, 150))  # what BiRefNet returns for solid areas
        mask.paste(128, (48, 50, 50, 150))
        return mask.point(lambda v: 255 if v > 126 else 0) if post_process_mask else mask

    monkeypatch.setattr(sys.modules["rembg"], "remove", remove)
    image_id = upload(png(product_photo()))
    client.post("/api/remove-bg", json={"image_id": image_id})
    alpha = pixels(fetch(image_id, "nobg"))[:, :, 3]
    assert alpha[5, 5] == 0 and alpha[100, 100] == 255
    assert 100 < alpha[100, 49] < 156


# --- touch-up keeps transparency


@pytest.fixture
def lama(monkeypatch):
    """Replaces LaMa: paints the masked area green and records its calls."""
    from backend.services import inpainter

    calls = []

    def fake(img, mask):
        calls.append(img)
        out = img.copy()
        out[mask > 127] = (1, 200, 3)
        return out

    monkeypatch.setattr(inpainter, "_inpaint_with_lama", fake, raising=False)
    return calls


SCRATCH = (95, 95, 105, 105)  # inside the product
BACKGROUND_SPOT = (15, 15, 35, 35)


def test_scratch_on_cutout_is_repaired_not_erased(client, cutout, fetch, lama):
    body = {"image_id": cutout, "version": "nobg", "mask": mask_b64((200, 200), SCRATCH)}
    assert client.post("/api/inpaint", json=body).status_code == 200
    arr = pixels(fetch(cutout, "inpainted"))
    assert tuple(arr[100, 100]) == (1, 200, 3, 255)
    assert tuple(arr[5, 5]) == (0, 0, 0, 0), "background must stay transparent"


def test_leftover_on_cutout_background_is_erased(client, upload, fetch, lama):
    img = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
    img.paste((*RED, 255), (60, 60, 140, 140))
    img.paste((*BLUE, 255), (20, 20, 30, 30))
    image_id = upload(png(img))
    body = {"image_id": image_id, "mask": mask_b64((200, 200), BACKGROUND_SPOT)}
    assert client.post("/api/inpaint", json=body).status_code == 200
    arr = pixels(fetch(image_id, "inpainted"))
    assert arr[25, 25, 3] < 30 and tuple(arr[100, 100]) == (*RED, 255)
    assert lama == []


@pytest.mark.parametrize("mode, box, repaired", [
    ("auto", SCRATCH, True), ("auto", BACKGROUND_SPOT, False), ("fill", SCRATCH, False), ("ai", BACKGROUND_SPOT, True),
])
def test_touch_up_on_plain_background_photo(client, upload, fetch, lama, mode, box, repaired):
    image_id = upload(png(product_photo()))
    body = {"image_id": image_id, "mode": mode, "mask": mask_b64((200, 200), box)}
    assert client.post("/api/inpaint", json=body).status_code == 200
    img = fetch(image_id, "inpainted")
    assert img.mode == "RGB" and bool(lama) == repaired
    if repaired:
        assert img.getpixel(((box[0] + box[2]) // 2,) * 2) == (1, 200, 3)


def test_ai_sees_white_instead_of_hidden_pixels(client, cutout, lama):
    body = {"image_id": cutout, "version": "nobg", "mode": "ai", "mask": mask_b64((200, 200), SCRATCH)}
    client.post("/api/inpaint", json=body)
    assert tuple(lama[0][5, 5]) == (255, 255, 255)


# --- orientation


@pytest.fixture
def rotated(upload):
    """Stored 80x40 and tagged to display as 40x80, with red at the displayed top."""
    img = Image.new("RGB", (80, 40), BLUE)
    img.paste(RED, (0, 0, 40, 40))
    exif = Image.Exif()
    exif[0x0112] = 6  # rotate 90 degrees clockwise to display
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=95, exif=exif)
    return upload(buf.getvalue(), "phone.jpg")


def test_every_operation_uses_the_displayed_orientation(client, rotated, fetch):
    def check(img, size):
        img = img.convert("RGB")
        assert img.size == size
        top, bottom = img.getpixel((size[0] // 2, size[1] // 4)), img.getpixel((size[0] // 2, size[1] * 3 // 4))
        assert near(top, RED, 25) and near(bottom, BLUE, 25)

    data = client.post("/api/export", json={"image_id": rotated, "format": "png"}).content
    check(Image.open(io.BytesIO(data)), (40, 80))

    client.post("/api/crop", json={"image_id": rotated, "x": 0, "y": 0, "width": 40, "height": 80})
    check(fetch(rotated, "cropped"), (40, 80))

    layer = {"image_id": rotated, "x": 0, "y": 0, "width": 40, "height": 80}
    client.post("/api/compose", json={"layers": [layer], "canvas_width": 40, "canvas_height": 80})
    check(fetch(rotated, "composed"), (40, 80))

    client.post("/api/remove-bg", json={"image_id": rotated})
    assert fetch(rotated, "nobg").size == (40, 80)

    client.post("/api/enhance", json={
        "image_id": rotated, "version": "cropped", "output_size": 160, "padding_pct": 0, "shadow": False,
    })
    check(fetch(rotated, "enhanced"), (160, 160))


def test_progressive_jpeg_loads(client, upload):
    """Commit 3973657 moved to OpenCV because Pillow read these as all zeros on one machine."""
    buf = io.BytesIO()
    product_photo().save(buf, format="JPEG", quality=95, progressive=True)
    image_id = upload(buf.getvalue(), "photo.jpg")
    img = Image.open(io.BytesIO(client.post("/api/export", json={"image_id": image_id}).content))
    assert near(img.getpixel((100, 100)), RED) and near(img.getpixel((5, 5)), BLUE)


# --- versions


def test_batch_remove_bg_reports_versions(client, upload):
    ids = [upload(png(product_photo())) for _ in range(2)]
    results = client.post("/api/remove-bg/batch", json={"image_ids": ids}).json()["results"]
    assert [r["versions"] for r in results] == [["nobg"], ["nobg"]]


def test_crop_reports_versions(client, upload):
    image_id = upload(png(product_photo()))
    res = client.post("/api/crop", json={"image_id": image_id, "x": 0, "y": 0, "width": 10, "height": 10})
    assert res.json()["versions"] == ["cropped"]


def test_repeated_edit_becomes_the_latest_version(client, cutout):
    client.post("/api/crop", json={"image_id": cutout, "x": 0, "y": 0, "width": 10, "height": 10})
    res = client.post("/api/remove-bg", json={"image_id": cutout})
    assert res.json()["versions"] == ["cropped", "nobg"]


def test_missing_version_is_404_not_the_original(client, upload):
    image_id = upload(png(product_photo()))
    assert client.get(f"/api/images/{image_id}?version=nobg").status_code == 404
    assert client.post("/api/export", json={"image_id": image_id, "version": "nobg"}).status_code == 404
    assert client.get(f"/api/images/{image_id}").status_code == 200


def test_revisions_rise_on_every_save_and_are_returned_everywhere(client, upload):
    res = client.post("/api/upload", files={"files": ("a.png", png(product_photo()))})
    entry = res.json()["images"][0]
    assert entry["version_revisions"] == {}
    i = entry["image_id"]
    box = {"x": 0, "y": 0, "width": 100, "height": 100}
    mask = mask_b64((200, 200), (45, 45, 80, 80))
    calls = [
        ("remove-bg", {"image_id": i}, {"nobg": 1}),
        ("inpaint", {"image_id": i, "version": "nobg", "mask": mask}, {"nobg": 1, "inpainted": 2}),
        ("remove-bg", {"image_id": i}, {"inpainted": 2, "nobg": 3}),
        ("crop", {"image_id": i, **box}, {"inpainted": 2, "nobg": 3, "cropped": 4}),
        ("enhance", {"image_id": i, "output_size": 100}, {"inpainted": 2, "nobg": 3, "cropped": 4, "enhanced": 5}),
    ]
    for path, body, expected in calls:
        assert client.post(f"/api/{path}", json=body).json()["version_revisions"] == expected
    batch = client.post("/api/remove-bg/batch", json={"image_ids": [i]}).json()["results"][0]
    assert batch["version_revisions"]["nobg"] == 6
    composed = client.post("/api/compose", json={"layers": [{"image_id": i, **box}]}).json()
    assert composed["version_revisions"]["composed"] == 7
    listed = client.get("/api/images").json()["images"][0]
    assert listed["version_revisions"] == composed["version_revisions"]
    assert listed["versions"][-1] == "composed"


def test_export_defaults_to_the_latest_version(client, cutout):
    client.post("/api/crop", json={"image_id": cutout, "x": 0, "y": 0, "width": 50, "height": 50})
    client.post("/api/enhance", json={"image_id": cutout, "output_size": 120})
    export = client.post("/api/export", json={"image_id": cutout}).content
    assert Image.open(io.BytesIO(export)).size == (120, 120)
    explicit = client.post("/api/export", json={"image_id": cutout, "version": "cropped"}).content
    assert Image.open(io.BytesIO(explicit)).size == (50, 50)


def test_enhance_defaults_to_the_touched_up_cutout(client, cutout, fetch):
    # Erase the left half of the product: the remaining 50x100 fills the height, not the width
    mask = mask_b64((200, 200), (0, 0, 100, 200))
    client.post("/api/inpaint", json={"image_id": cutout, "version": "nobg", "mode": "fill", "mask": mask})
    client.post("/api/enhance", json={"image_id": cutout, "output_size": 200, "shadow": False, "padding_pct": 0})
    assert fetch(cutout, "enhanced").getpixel((5, 100)) == (255, 255, 255)


# --- export size


@pytest.mark.parametrize("fmt", ["png", "webp", "jpg"])
def test_export_size_fits_and_pads(client, upload, fmt):
    image_id = upload(png(Image.new("RGB", (100, 50), RED)))
    body = {"image_id": image_id, "format": fmt, "output_width": 200, "output_height": 200}
    img = Image.open(io.BytesIO(client.post("/api/export", json=body).content))
    assert img.size == (200, 200)
    corner, centre = img.getpixel((100, 10)), img.getpixel((100, 100))
    assert near(corner[:3], (255, 255, 255)) if fmt == "jpg" else corner[3] == 0
    assert near(centre[:3], RED)


def test_export_size_must_be_complete_and_bounded(client, upload):
    image_id = upload(png(product_photo()))
    for size in ({"output_width": 10}, {"output_width": 0, "output_height": 5}, {"output_width": 9999, "output_height": 5}):
        assert client.post("/api/export", json={"image_id": image_id, **size}).status_code == 422


def test_unknown_images_are_404(client, upload):
    for path in ("export", "enhance"):
        assert client.post(f"/api/{path}", json={"image_id": "missing"}).status_code == 404
    layer = {"image_id": upload(png(product_photo()))}
    body = {"layers": [layer], "target_image_id": "missing"}
    assert client.post("/api/compose", json=body).status_code == 404


# --- enhance and compose


@pytest.mark.parametrize("mode", ["L", "I;16"])
def test_enhance_accepts_greyscale(client, upload, fetch, mode):
    value = 128 if mode == "L" else 128 * 257
    arr = np.full((60, 60), value, dtype=np.uint8 if mode == "L" else np.uint16)
    image_id = upload(png(Image.fromarray(arr)))
    res = client.post("/api/enhance", json={"image_id": image_id, "output_size": 200})
    assert res.status_code == 200
    assert near(fetch(image_id, "enhanced").getpixel((100, 100)), (128, 128, 128))


def test_enhance_shadow_is_subtle(client, cutout, fetch):
    client.post("/api/enhance", json={"image_id": cutout, "output_size": 400})
    arr = pixels(fetch(cutout, "enhanced").convert("L"))
    outside = np.concatenate([arr[:38].ravel(), arr[363:].ravel()])
    assert outside.min() < 255, "there is a shadow"
    assert outside.min() >= 255 - 40, "at no more than 40/255 opacity"


def test_soft_edges_blend_with_the_layer_below_only(client, upload, fetch):
    bottom = upload(png(Image.new("RGB", (50, 50), (0, 0, 0))))
    top = upload(png(Image.new("RGBA", (50, 50), (0, 0, 0, 128))))
    box = {"x": -5, "y": -5, "width": 50, "height": 50}
    layers = [{"image_id": bottom, **box}, {"image_id": top, **box}]
    client.post("/api/compose", json={"layers": layers, "canvas_width": 60, "canvas_height": 60})
    img = fetch(bottom, "composed")
    assert img.getpixel((20, 20)) == (0, 0, 0), "white canvas must not bleed through"
    assert img.getpixel((55, 55)) == (255, 255, 255)


def test_compose_uses_the_original_unless_a_version_is_sent(client, cutout, fetch):
    layer = {"image_id": cutout, "width": 200, "height": 200}
    size = {"canvas_width": 200, "canvas_height": 200}
    client.post("/api/compose", json={"layers": [layer], **size})
    assert fetch(cutout, "composed").getpixel((5, 5)) == BLUE
    client.post("/api/compose", json={"layers": [{**layer, "version": "nobg"}], **size})
    assert fetch(cutout, "composed").getpixel((5, 5)) == (255, 255, 255)


# --- models


def test_default_model_is_offered_and_bria_is_not(client):
    body = client.get("/api/models/bg").json()
    assert body["default"] == "birefnet-general-lite"
    assert body["default"] in body["models"]
    assert all(m.startswith("birefnet") for m in body["models"])


@pytest.mark.parametrize("model", ["bria-rmbg", "u2net", "nonsense", "birefnet-general", "birefnet-portrait"])
def test_unlisted_models_are_rejected(client, upload, model):
    """Only the pinned lite file from outside: the other BiRefNet names would download rembg's unchecked, larger
    files and run them under lite's memory check."""
    image_id = upload(png(product_photo()))
    assert client.post("/api/remove-bg", json={"image_id": image_id, "model": model}).status_code == 422
    assert client.post("/api/remove-bg/batch", json={"image_ids": [image_id], "model": model}).status_code == 422
    assert client.post(f"/api/images/{image_id}/cutout", json={"model": model}).status_code == 422
    assert client.post("/api/batches", json={"model": model}).status_code == 422


def test_only_lite_is_offered(client):
    assert client.get("/api/models/bg").json()["models"] == ["birefnet-general-lite"]


def test_lite_is_still_accepted_by_name(client, upload):
    image_id = upload(png(product_photo()))
    assert client.post("/api/remove-bg", json={"image_id": image_id, "model": "birefnet-general-lite"}).status_code == 200
    assert client.post(f"/api/images/{image_id}/cutout", json={"model": "birefnet-general-lite"}).status_code in (200, 202)
    assert client.post("/api/batches", json={"model": "birefnet-general-lite"}).status_code == 201



def test_model_name_is_always_passed_to_rembg(client, upload, monkeypatch):
    names = []
    monkeypatch.setattr(sys.modules["rembg"], "new_session", lambda name, **kwargs: names.append(name))
    client.post("/api/remove-bg", json={"image_id": upload(png(product_photo()))})
    assert names == ["birefnet-general-lite"]


# --- app


def test_fake_cutout_is_visibly_simulated():
    from backend.services import fake_models

    for size in ((1200, 900), (300, 900), (200, 200)):
        mask = pixels(fake_models.background_mask(Image.new("RGB", size)))
        w, h = size
        middle = mask[h * 2 // 5 : h * 3 // 5, w // 5 : w * 4 // 5]
        assert 0.05 < (middle < 128).mean() < 0.8, "the word is cut out of the middle"


def test_fake_models_switch(client, upload, fetch, monkeypatch):
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    monkeypatch.setitem(sys.modules, "rembg", None)  # importing it would now fail
    monkeypatch.setitem(sys.modules, "iopaint", None)
    image_id = upload(png(product_photo()))
    assert client.post("/api/remove-bg", json={"image_id": image_id}).status_code == 200
    assert fetch(image_id, "nobg").getpixel((5, 5))[3] == 0
    body = {"image_id": image_id, "mode": "ai", "mask": mask_b64((200, 200), SCRATCH)}
    assert client.post("/api/inpaint", json=body).status_code == 200


def test_health(client, tmp_path, monkeypatch):
    from backend import app as app_module

    monkeypatch.setattr(app_module, "BUILD_COMMIT", tmp_path / ".build-commit")
    res = client.get("/api/health")
    assert res.json() == {"status": "ok", "commit": "unknown"}, "no build: unknown"
    assert res.headers["cache-control"] == "no-store"
    (tmp_path / ".build-commit").write_text("e781cf4757b9416f4c1f38e93f16fc1e6827442c\n")
    assert client.get("/api/health").json() == {"status": "ok", "commit": "e781cf4757b9416f4c1f38e93f16fc1e6827442c"}
    (tmp_path / ".build-commit").write_text("<script>not a commit</script>")
    assert client.get("/api/health").json()["commit"] == "unknown", "only a commit id is ever sent"


def test_importing_the_app_does_not_load_ml_libraries():
    code = "import sys, backend.app; print([m for m in ('rembg', 'torch', 'iopaint') if m in sys.modules])"
    root = Path(__file__).parents[2]
    out = subprocess.run([sys.executable, "-c", code], cwd=root, capture_output=True, text=True, check=True)
    assert out.stdout.strip() == "[]"


@pytest.mark.parametrize("platform, side, margin", [("ebay", 1600, 80), ("facebook", 1200, 96), ("square", 1080, 129)])
def test_marketplace_presets_have_no_shadow(client, cutout, platform, side, margin):
    client.post("/api/enhance", json={"image_id": cutout, "platform": platform})
    img = Image.open(io.BytesIO(client.get(f"/api/images/{cutout}?version=enhanced").content)).convert("RGB")
    assert img.size == (side, side)
    box = ImageChops.difference(img, Image.new("RGB", img.size, (255, 255, 255))).getbbox()
    assert min(box) == pytest.approx(margin, abs=3), "only the product, up to the padding"


def test_amazon_is_always_white(client, cutout):
    client.post("/api/enhance", json={"image_id": cutout, "platform": "amazon", "bgcolor": [0, 0, 255]})
    img = Image.open(io.BytesIO(client.get(f"/api/images/{cutout}?version=enhanced").content)).convert("RGB")
    assert img.getpixel((3, 3)) == (255, 255, 255)
