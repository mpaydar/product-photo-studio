"""Downloads never carry the camera's metadata: no location, no camera, no XMP or IPTC. Photos are turned upright
first, and a wide-gamut (Display P3) photo is converted to sRGB, never left with its colours read as sRGB."""
import io
import zipfile

import numpy as np
import pytest
from PIL import Image, ImageCms

from backend.services import batch_work

from .conftest import png, product_photo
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
    exif[0x8825] = {1: "N", 2: (1.0, 2.0, 0.0), 3: "E", 4: (3.0, 4.0, 0.0)}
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


# --- the stored original: no location, nothing else changed


def _with_exif(fmt: str, **save) -> tuple[bytes, Image.Image]:
    img = product_photo((240, 120))
    exif = Image.Exif()
    exif[0x0112] = 6
    exif[0x0110] = "Model X"
    exif[0x8825] = {1: "N", 2: (1.0, 2.0, 0.0), 3: "E", 4: (3.0, 4.0, 0.0)}
    exif[0x8769] = {0x9003: "2026:12:20 10:00:00", 0x927C: b"Apple iOS\0maker note with a place",
                    0xA431: "SERIAL123"}
    buf = io.BytesIO()
    img.save(buf, format=fmt, exif=exif, icc_profile=P3_PROFILE, **save)
    return buf.getvalue(), img


@pytest.mark.parametrize("fmt, save", [("JPEG", {"quality": 90}), ("PNG", {}), ("WEBP", {"lossless": True})])
def test_the_stored_original_has_no_location_and_is_otherwise_untouched(client, upload, fmt, save):
    sent, _ = _with_exif(fmt, **save)
    image_id = upload(sent, f"photo.{fmt.lower()}")
    stored = client.get(f"/api/images/{image_id}").content
    for mark in (b"maker note", b"SERIAL123"):
        assert mark not in stored
    with Image.open(io.BytesIO(stored)) as img, Image.open(io.BytesIO(sent)) as was:
        exif = img.getexif()
        assert 0x8825 not in exif and not exif.get_ifd(0x8825)
        assert exif[0x0112] == 6 and exif[0x0110] == "Model X", "orientation and camera model are kept"
        assert exif.get_ifd(0x8769).get(0x9003) == "2026:12:20 10:00:00"
        assert not {0x927C, 0xA431} & set(exif.get_ifd(0x8769))
        assert img.info.get("icc_profile") == P3_PROFILE
        assert np.array_equal(np.asarray(img), np.asarray(was)), "the pixels are the same"
    if fmt == "JPEG":  # not re-encoded: the compressed data is the same bytes
        assert stored[stored.index(b"\xff\xda"):] == sent[sent.index(b"\xff\xda"):]
    assert client.get(f"/api/images/{image_id}/status").json()  # and the photo still works


def test_the_extra_pictures_of_a_phone_mpo_are_dropped(client, upload):
    exif = Image.Exif()
    exif[0x8825] = {1: "N", 2: (1.0, 2.0, 0.0)}
    first, second = product_photo((200, 100)), Image.new("RGB", (50, 50), (9, 9, 9))
    buf = io.BytesIO()
    first.save(buf, format="MPO", save_all=True, append_images=[second], exif=exif, quality=90)
    sent = buf.getvalue()
    with Image.open(io.BytesIO(sent)) as img:
        assert img.format == "MPO" and img.n_frames == 2
    stored = client.get(f"/api/images/{upload(sent, 'phone.jpg')}").content
    with Image.open(io.BytesIO(stored)) as img:
        assert img.format == "JPEG" and getattr(img, "n_frames", 1) == 1
        assert not img.getexif().get_ifd(0x8825)
        assert img.size == (200, 100)
    assert stored.count(b"\xff\xd8") == 1


def test_a_file_that_cannot_be_parsed_is_kept_as_sent():
    from backend.services.private_metadata import strip_location

    assert strip_location(b"not a picture", ".jpg") == b"not a picture"


def test_small_copies_made_before_the_colour_fix_are_remade(client, library, upload):
    p3_id, plain_id = upload(p3_jpeg(), "p3.jpg"), upload(png(product_photo()), "plain.png")
    folder = {i: library.root / library._image("local", i)["batch_id"] for i in (p3_id, plain_id)}
    # As the old code left them: the P3 numbers kept, the profile dropped
    dull = io.BytesIO()
    Image.new("RGB", (60, 120), P3_COLOUR).save(dull, format="WEBP", quality=90)
    for i in (p3_id, plain_id):
        (folder[i] / f"{i}-thumb.webp").write_bytes(dull.getvalue())
        (folder[i] / f"{i}-preview.webp").write_bytes(dull.getvalue())
    assert batch_work.repair_colours(library) == 2
    with Image.open(folder[p3_id] / f"{p3_id}-thumb.webp") as thumb:
        assert np.abs(np.asarray(thumb.convert("RGB"), int)[30, 30] - _in_srgb()).max() <= 4
    assert not (folder[p3_id] / f"{p3_id}-preview.webp").exists(), "made again when asked for"
    assert (folder[plain_id] / f"{plain_id}-thumb.webp").read_bytes() == dull.getvalue(), "sRGB photos untouched"
    assert (folder[plain_id] / f"{plain_id}-preview.webp").exists()
    preview = client.get(f"/api/images/{p3_id}", params={"size": "preview"})
    with Image.open(io.BytesIO(preview.content)) as img:
        assert np.abs(np.asarray(img.convert("RGB"), int)[60, 30] - _in_srgb()).max() <= 4


def test_only_a_library_from_before_the_fix_is_repaired(tmp_path):
    from backend.services.library import Library

    fresh = Library(tmp_path / "new")
    assert not fresh.made_before_colours
    fresh._db.executescript("ALTER TABLE revisions DROP COLUMN edge_check; ALTER TABLE batches DROP COLUMN title; ALTER TABLE batches DROP COLUMN category;"
                            " ALTER TABLE batches DROP COLUMN no_wear; ALTER TABLE batches DROP COLUMN item_revision;"
                            " ALTER TABLE photos DROP COLUMN shot_id; ALTER TABLE photos DROP COLUMN shot_index; ALTER TABLE photos DROP COLUMN real_background;"
                            " PRAGMA user_version = 6;")
    fresh.close()
    assert Library(tmp_path / "new").made_before_colours


# The tester's markers (feedback/mk-gps.py): free text a camera, an editor or a phone app can write anywhere
MARKED = [b"FBTEST", b"SN-FB7731", b"exif:GPS", b"40.7367"]


def _marked_exif() -> Image.Exif:
    exif = Image.Exif()
    exif[0x0112] = 1
    exif[0x010F], exif[0x0110] = "TestCam", "TC-1"  # make and model: kept
    exif[0x010E] = "Description FBTEST"
    exif[0x013B] = "Artist FBTEST"
    exif[0x013C] = "Host FBTEST"
    exif[0x8298] = "Copyright FBTEST"
    for tag in range(0x9C9B, 0x9CA0):  # XPTitle … XPSubject, UTF-16
        exif[tag] = "XP FBTEST".encode("utf-16-le") + b"\0\0"
    inner = exif.get_ifd(0x8769)
    inner[0x9003] = "2019:07:04 12:34:56"
    inner[0xA431] = "SN-FB7731"
    inner[0x9286] = b"ASCII\0\0\0Comment FBTEST"
    exif.get_ifd(0x8825).update({1: "N", 2: (40.0, 44.0, 12.34), 3: "W", 4: (73.0, 59.0, 7.4)})
    return exif


def _segment(marker: int, body: bytes) -> bytes:
    return b"\xff" + bytes([marker]) + (len(body) + 2).to_bytes(2, "big") + body


def marked_jpeg() -> bytes:
    buf = io.BytesIO()
    product_photo((240, 120)).save(buf, format="JPEG", exif=_marked_exif(), icc_profile=P3_PROFILE, quality=90)
    data = buf.getvalue()
    extras = (_segment(0xE1, b"http://ns.adobe.com/xap/1.0/\0<x:xmpmeta exif:GPSLatitude='40,44N'/>")
              + _segment(0xED, b"Photoshop 3.0\x008BIM\x04\x04\0\0\0\0\0\x13\x1c\x02\x5a\0\x0fBrooklyn-FBTEST")
              + _segment(0xFE, b"Taken at 123 FBTEST Street")
              + _segment(0xEB, b"JP\0\0maker block 40.7367 -73.9853")  # an APPn nobody asked for
              + _segment(0xEE, b"Adobe\0d\0\0\0\0\x01"))  # Adobe's colour marker: kept
    return data[:2] + extras + data[2:]


def marked_png() -> bytes:
    from PIL.PngImagePlugin import PngInfo

    info = PngInfo()
    info.add_text("Comment", "Taken at 123 FBTEST Street")
    info.add_text("Location", "40.7367 -73.9853 FBTEST")
    info.add_text("Author", "FBTEST", zip=True)
    info.add_itxt("Description", "SN-FB7731")
    info.add_itxt("XML:com.adobe.xmp", "<x:xmpmeta exif:GPSLatitude='40,44N'/>")
    buf = io.BytesIO()
    product_photo((240, 120)).save(buf, format="PNG", exif=_marked_exif(), icc_profile=P3_PROFILE, pnginfo=info)
    return buf.getvalue()


def marked_webp() -> bytes:
    buf = io.BytesIO()
    product_photo((240, 120)).save(buf, format="WEBP", exif=_marked_exif(), icc_profile=P3_PROFILE, lossless=True,
                                   xmp=b"<x:xmpmeta exif:GPSLatitude='40,44N'/>")
    return buf.getvalue()


@pytest.mark.parametrize("make, name", [(marked_jpeg, "m.jpg"), (marked_png, "m.png"), (marked_webp, "m.webp")])
def test_the_stored_original_keeps_no_free_text(client, upload, make, name):
    sent = make()
    for mark in (b"FBTEST", b"SN-FB7731"):
        assert mark in sent
    stored = client.get(f"/api/images/{upload(sent, name)}").content
    for mark in MARKED:
        assert mark not in stored, f"{name}: {mark!r} is still in the stored original"
    with Image.open(io.BytesIO(stored)) as img, Image.open(io.BytesIO(sent)) as was:
        exif = img.getexif()
        assert (exif[0x010F], exif[0x0110]) == ("TestCam", "TC-1"), "make and model are kept"
        assert exif.get_ifd(0x8769).get(0x9003) == "2019:07:04 12:34:56", "and the time taken"
        assert img.info.get("icc_profile") == P3_PROFILE
        assert not {k for k in img.info if k not in ("icc_profile", "exif", "dpi", "jfif", "jfif_version",
                                                    "jfif_unit", "jfif_density", "adobe", "adobe_transform",
                                                    "loop", "background", "duration", "timestamp")}, img.info
        assert np.array_equal(np.asarray(img), np.asarray(was)), "the pixels are the same"
    if name.endswith(".jpg"):
        assert b"\xff\xee" in stored[:stored.index(b"\xff\xda")], "Adobe's marker is kept"
        assert stored[stored.index(b"\xff\xda"):] == sent[sent.index(b"\xff\xda"):]


# The EXIF time the camera writes on the device (frontend/src/camera/exifWrite.ts), byte for byte as its unit test
# checks it (SEGMENT_2026_12_25_0840_PLUS0100): keep both in step
CAMERA_EXIF_TIME = bytes.fromhex(
    "ffe1005b4578696600004d4d002a00000008000187690004000000010000001a00000000000290030002000000140000003890110002"
    "000000070000004c00000000323032363a31323a32352030383a34303a3132002b30313a303000"
)


def test_camera_exif_time_is_read():
    """A still from the live view has no EXIF; the time the device writes in is what the server reads as taken_at."""
    buf = io.BytesIO()
    Image.new("RGB", (64, 48), (120, 130, 140)).save(buf, format="JPEG", quality=90)
    data = buf.getvalue()
    assert batch_work._taken_at(data) is None
    # After the JFIF APP0, where the device puts it
    app0_end = 4 + int.from_bytes(data[4:6], "big")
    with_time = data[:app0_end] + CAMERA_EXIF_TIME + data[app0_end:]
    assert batch_work._taken_at(with_time) == "2026-12-25T08:40:12+01:00"
    with Image.open(io.BytesIO(with_time)) as img:
        img.load()  # still a good picture
        assert img.size == (64, 48)
