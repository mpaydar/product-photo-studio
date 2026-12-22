"""Downloads never carry the camera's metadata: no location, no camera, no XMP or IPTC. Photos are turned upright
first, and a wide-gamut (Display P3) photo is converted to sRGB, never left with its colours read as sRGB."""
import io
import zipfile

import numpy as np
import pytest
from PIL import Image, ImageCms

from backend.services import batch_work

from .conftest import product_photo
from .test_collages import make_file, state as collage_state

FORMATS = ["jpg", "png", "webp"]
# Bytes that only the uploaded metadata contains
MARKS = [b"TestCam", b"Exif", b"xmpmeta", b"Photoshop 3.0", b"8BIM", b"NotForSale"]
XMP = b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description NotForSale="1"/></rdf:RDF></x:xmpmeta>'


def tagged_jpeg() -> bytes:
    """A wide photo with GPS, a camera, XMP, IPTC, and orientation 6 (shown turned a quarter clockwise)."""
    img = product_photo((240, 120))
    exif = Image.Exif()
    exif[0x0112] = 6
    exif[0x010F] = "TestCam"
    exif[0x8825] = {1: "N", 2: (40.0, 44.0, 0.0), 3: "W", 4: (73.0, 59.0, 0.0)}
    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif, xmp=XMP, quality=92)
    data = buf.getvalue()
    iptc = b"Photoshop 3.0\x008BIM\x04\x04\x00\x00\x00\x00\x00\x0c\x1c\x02\x05\x00\x07TestCam\x00"
    app13 = b"\xff\xed" + (len(iptc) + 2).to_bytes(2, "big") + iptc
    return data[:2] + app13 + data[2:]


def assert_clean(data: bytes, where: str, upright: bool = True) -> None:
    for mark in MARKS:
        assert mark not in data, f"{where}: {mark!r} is in the file"
    with Image.open(io.BytesIO(data)) as img:
        assert not img.getexif(), f"{where}: has EXIF"
        assert not {"exif", "xmp", "XML:com.adobe.xmp", "photoshop"} & set(img.info), f"{where}: {set(img.info)}"
        assert not upright or img.height > img.width, f"{where}: not turned upright"


def test_the_upload_has_everything_the_check_looks_for():
    data = tagged_jpeg()
    for mark in MARKS:
        assert mark in data
    with Image.open(io.BytesIO(data)) as img:
        assert img.getexif().get_ifd(0x8825) and "photoshop" in img.info and "xmp" in img.info


@pytest.mark.parametrize("fmt", FORMATS)
def test_single_downloads_have_no_metadata(client, upload, fmt):
    image_id = upload(tagged_jpeg(), "tagged.jpg")
    res = client.post("/api/export", json={"image_id": image_id, "format": fmt})
    assert_clean(res.content, f"export {fmt}")
    res = client.post(f"/api/images/{image_id}/render", json={"state": {"version": 1}, "format": fmt})
    assert res.status_code == 200, res.text
    assert_clean(res.content, f"edit {fmt}")
    zipped = client.post("/api/export/batch", json={"image_ids": [image_id], "format": fmt}).content
    with zipfile.ZipFile(io.BytesIO(zipped)) as zf:
        assert_clean(zf.read(zf.namelist()[0]), f"zip {fmt}")


@pytest.mark.parametrize("fmt", FORMATS)
def test_collage_and_batch_files_have_no_metadata(client, library, upload, fmt):
    image_id = upload(tagged_jpeg(), "tagged.jpg")
    collage = client.post("/api/collages", json={"state": collage_state(image_id)}).json()["id"]
    made = make_file(client, library, collage, format=fmt)
    assert_clean(client.get(made["download_url"]).content, f"collage {fmt}", upright=False)
    batch = client.post("/api/batches", json={"marketplaces": ["ebay"]}).json()["id"]
    photos = [client.post(f"/api/batches/{batch}/photos", files={"file": (f"{key}.jpg", tagged_jpeg())},
                          data={"client_key": key}).json()["id"] for key in "ab"]
    while batch_work.process_next_photo(library):
        pass
    client.put(f"/api/batches/{batch}/photos/{photos[1]}/edit",  # one drawn from its edit, one as it is
               json={"state": {"version": 1, "adjust": {"brightness": 0.1}}, "base_revision": 0})
    export = client.post(f"/api/batches/{batch}/exports", json={"marketplaces": ["ebay"], "format": fmt}).json()
    while batch_work.build_next_export(library):
        pass
    url = client.get(f"/api/batches/{batch}/exports/{export['id']}").json()["download_url"]
    with zipfile.ZipFile(io.BytesIO(client.get(url).content)) as zf:
        assert len(zf.namelist()) == 2
        for name in zf.namelist():
            assert_clean(zf.read(name), f"batch {fmt} {name}", upright=False)  # square for eBay


def _p3_profile() -> bytes:
    """A Display P3 ICC profile (v2: P3 primaries, D65 white adapted to D50, gamma 2.2), built here so the
    test needs no file."""
    import struct

    def xyz(*v):
        return b"XYZ \0\0\0\0" + b"".join(struct.pack(">i", round(c * 65536)) for c in v)

    desc_text = b"Display P3 test\0"
    tags = [(b"desc", b"desc\0\0\0\0" + struct.pack(">I", len(desc_text)) + desc_text + bytes(4 + 4 + 2 + 1 + 67)),
            (b"wtpt", xyz(0.964203, 1.0, 0.824905)),
            (b"rXYZ", xyz(0.515102, 0.241196, -0.001053)),
            (b"gXYZ", xyz(0.291965, 0.692236, 0.041882)),
            (b"bXYZ", xyz(0.157153, 0.066574, 0.784073))]
    curve = b"curv\0\0\0\0" + struct.pack(">IH", 1, 0x0233) + b"\0\0"  # gamma 2.2
    tags += [(b"rTRC", curve), (b"gTRC", curve), (b"bTRC", curve), (b"cprt", b"text\0\0\0\0none\0\0\0\0")]
    offset, table, body = 128 + 4 + 12 * len(tags), b"", b""
    for sig, data in tags:
        data += bytes(-len(data) % 4)
        table += sig + struct.pack(">II", offset + len(body), len(data))
        body += data
    size = offset + len(body)
    header = (struct.pack(">I", size) + b"lcms" + bytes([2, 0x10, 0, 0]) + b"mntrRGB XYZ " + bytes(12)
              + b"acsp" + bytes(24) + struct.pack(">I", 0)
              + b"".join(struct.pack(">i", round(c * 65536)) for c in (0.9642, 1.0, 0.8249)) + bytes(48))
    return header + struct.pack(">I", len(tags)) + table + body


P3_PROFILE = _p3_profile()
P3_COLOUR = (200, 80, 40)


def p3_jpeg() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (120, 240), P3_COLOUR).save(buf, format="JPEG", quality=100, subsampling=0,
                                                 icc_profile=P3_PROFILE)
    return buf.getvalue()


def _in_srgb() -> np.ndarray:
    p3 = ImageCms.ImageCmsProfile(io.BytesIO(P3_PROFILE))
    img = ImageCms.profileToProfile(Image.new("RGB", (1, 1), P3_COLOUR), p3, ImageCms.createProfile("sRGB"))
    return np.asarray(img, int)[0, 0]


def test_the_p3_check_can_tell_the_difference():
    assert np.abs(_in_srgb() - P3_COLOUR).max() > 8


@pytest.mark.parametrize("fmt", FORMATS)
def test_a_p3_photo_is_never_left_with_the_wrong_colours(client, upload, fmt):
    image_id = upload(p3_jpeg(), "p3.jpg")
    data = client.post("/api/export", json={"image_id": image_id, "format": fmt}).content
    with Image.open(io.BytesIO(data)) as img:
        profile = img.info.get("icc_profile")
        rgb = np.asarray(img.convert("RGB"), int)[img.height // 2, img.width // 2]
    if profile:  # kept: then it is the photo's own, over its own pixels
        assert profile == P3_PROFILE and np.abs(rgb - P3_COLOUR).max() <= 4, rgb
    else:  # dropped: then the pixels were converted to sRGB
        assert np.abs(rgb - _in_srgb()).max() <= 4, (rgb, _in_srgb())
