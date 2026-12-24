"""After a retake the photo shows a new picture: a cutout of the earlier one must never stand for it (status, the
plain cutout, exports, queueing, collages). Undo brings the earlier picture's versions back and hides the new one's."""
import io

from PIL import Image

from .conftest import png, product_photo
from .test_replace import _cut_out_photo, _replace, run_all

OLD, NEW = (200, 160), (320, 240)


def _status(client, image):
    return client.get(f"/api/images/{image}/status").json()


def _size(res):
    assert res.status_code == 200, res.text
    return Image.open(io.BytesIO(res.content)).size


def test_the_earlier_pictures_cutout_is_not_the_new_photos(client, upload, library):
    image, first = _cut_out_photo(client, upload, library)
    assert _replace(client, image, 0).status_code == 200  # no saved edit: nothing queues a cutout
    body = _status(client, image)
    assert body["versions"] == [] and body["version_revisions"] == {} and body["edge_check"] is None
    res = client.get(f"/api/images/{image}", params={"version": "nobg"})
    assert res.status_code == 404, "never the old picture's cutout"
    assert _size(client.get(f"/api/images/{image}", params={"revision": first})) == OLD, "by number, for Undo"
    assert _size(client.post("/api/export", json={"image_id": image})) == NEW, "the new picture, not the old cutout"
    from backend.services.library import PIXEL_EDITS

    assert library.latest_version("local", image, among=PIXEL_EDITS) is None, \
        "enhance (its default input) works from the new original, not the old cutout"
    assert client.post("/api/enhance", json={"image_id": image}).status_code == 200

    # Asking for a cutout now makes one of the new picture
    assert client.post(f"/api/images/{image}/cutout").status_code == 202
    run_all(library)
    body = _status(client, image)
    assert body["version_revisions"]["nobg"] > first
    assert _size(client.get(f"/api/images/{image}", params={"version": "nobg"})) == NEW


def test_undo_brings_the_earlier_cutout_back_and_hides_the_new_ones(client, upload, library):
    image, first = _cut_out_photo(client, upload, library)
    retake = _replace(client, image, 0).json()
    client.post(f"/api/images/{image}/cutout")
    run_all(library)
    new_cut = _status(client, image)["version_revisions"]["nobg"]
    assert new_cut > first
    undo = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": retake["edit"]["revision"]})
    assert undo.status_code == 200, undo.text
    body = _status(client, image)
    assert body["version_revisions"] == {"nobg": first}, "the earlier picture's cutout again, not the undone one's"
    assert _size(client.get(f"/api/images/{image}", params={"version": "nobg"})) == OLD
    # Hidden, not deleted: the row and its file stay until the photo's normal retention ends
    row = library._one("SELECT * FROM revisions WHERE photo_id = ? AND number = ?", image, new_cut)
    assert row is not None and library._path(library._one("SELECT batch_id FROM photos WHERE id = ?", image)
                                             ["batch_id"], row["file"]).is_file()
    assert _size(client.get(f"/api/images/{image}", params={"revision": new_cut})) == NEW, "by exact number only"
    assert client.post(f"/api/images/{image}/cutout").status_code == 200, "it has its cutout"
    # A cutout made after the Undo is the photo's newest, as for any photo
    assert client.post("/api/remove-bg", json={"image_id": image}).status_code == 200
    later = _status(client, image)["version_revisions"]["nobg"]
    assert later > new_cut and _size(client.get(f"/api/images/{image}", params={"version": "nobg"})) == OLD


def test_a_collage_is_not_told_the_old_cutout_is_ready(client, upload, library):
    from .test_collages import state as collage_state

    image, first = _cut_out_photo(client, upload, library)
    other = upload(png(product_photo()))
    layout = collage_state(image, other, cutouts={image: first})
    url = f"/api/collages/{client.post('/api/collages', json={'state': layout}).json()['id']}"
    layer = layout["layers"][0]["id"]
    assert client.get(url).json()["layers"][layer]["cutout_ready"] == first
    retake = _replace(client, image, 0).json()
    assert client.get(url).json()["layers"][layer]["cutout_ready"] is None
    client.post(f"/api/images/{image}/cutout")
    run_all(library)
    new_cut = _status(client, image)["version_revisions"]["nobg"]
    assert client.get(url).json()["layers"][layer]["cutout_ready"] == new_cut
    client.post(f"/api/images/{image}/replace/undo", json={"base_revision": retake["edit"]["revision"]})
    assert client.get(url).json()["layers"][layer]["cutout_ready"] == first, "the undone picture's is not offered"


def test_a_photo_never_retaken_is_unchanged(client, upload, library):
    image, first = _cut_out_photo(client, upload, library)
    assert _status(client, image)["version_revisions"] == {"nobg": first}
    assert client.post(f"/api/images/{image}/cutout").status_code == 200
    assert library._one("SELECT COUNT(*) n FROM pictures_gone")["n"] == 0
