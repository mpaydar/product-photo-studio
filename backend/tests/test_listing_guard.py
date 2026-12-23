"""Serials never go into a listing unnoticed (OCR spike §7.2): warn, never change what the seller typed."""
from backend.services import batch_work
from backend.services.listing_guard import check_text
from backend.services.text_read import keyed_hash

from .conftest import png, product_photo
from .test_text_read import ocr  # noqa: F401

SECRET = b"k" * 32


def kinds(text, hashes=frozenset()):
    return [(f["kind"], text[f["start"]:f["end"]]) for f in check_text(text, set(hashes), SECRET)]


def test_what_warns_and_what_does_not():
    assert kinds("Works great. IMEI 490154203237518, unlocked") == [("imei", "490154203237518")]
    assert kinds("IMEI 4901 5420 3237 518") == [("imei", "4901 5420 3237 518")]
    assert kinds("Order 490154203237519") == [], "15 digits without a valid check digit"
    assert kinds("S/N: CN0K4X2D7486 on the bottom") == [("serial", "CN0K4X2D7486")]
    assert kinds("Serial number C02XL0ABJGH5") == [("serial", "C02XL0ABJGH5")]
    assert kinds("Serial: ask me") == [], "no digits: not a value"
    for model in ("Dell Latitude 7490", "MacBook Pro A2338", "Model P26S, 16GB/512GB", "Call 555-010-4477"):
        assert kinds(model) == [], model


def test_a_value_from_the_photos_however_it_is_typed():
    hashes = {keyed_hash(SECRET, "CN0K4X2D7486")}
    for typed in ("CN0K4X2D7486", "cn0k-4x2d-7486", "CN0K 4X2D 7486"):
        assert kinds(f"Laptop {typed} works", hashes) == [("from_photo", typed)], typed
    assert kinds("Laptop CN0K, 4X2D 7486", hashes) == [], "a comma: separate words"


def test_listing_warnings_from_the_photos_label(client, upload, library, ocr):  # noqa: F811
    image_id = upload(png(product_photo()))
    client.post(f"/api/images/{image_id}/text")
    assert batch_work.process_next_text(library, idle=False)
    url = f"/api/images/{image_id}/listing"
    text = "Dell P26S. Serial CN0K 4X2D 7486 if you need it."
    body = client.patch(url, json={"description": {"ebay": text}, "model": "P26S"}).json()
    assert body["listing"]["description"]["ebay"] == text, "never changed"
    warnings = body["listing"]["warnings"]
    assert [(w["field"], w["kind"], text[w["start"]:w["end"]]) for w in warnings] == [
        ("description.ebay", "from_photo", "CN0K 4X2D 7486")]
    assert client.get(url).json()["warnings"] == warnings
    check = client.post(f"{url}/check", json={"text": f"Copy: {text}"}).json()
    assert [w["kind"] for w in check["warnings"]] == ["from_photo"]
    assert client.patch(url, json={"description": {"ebay": "Dell P26S"}}).json()["listing"]["warnings"] == []


def test_without_a_read_it_still_warns_on_imeis(client, upload):
    image_id = upload(png(product_photo()))
    body = client.patch(f"/api/images/{image_id}/listing", json={"issue_note": "IMEI 490154203237518"}).json()
    assert [(w["field"], w["kind"]) for w in body["listing"]["warnings"]] == [("issue_note", "imei")]
    assert client.get(f"/api/images/{image_id}/listing").json()["warnings"][0]["kind"] == "imei"
