import re

from backend.services.library import SINGLE_RETENTION
from backend.services.rules import marketplace_rules

RULES = marketplace_rules()


def test_rules_are_served_and_complete(client, monkeypatch):
    monkeypatch.delenv("STUDIO_ITEMS", raising=False)
    served = client.get("/api/rules").json()
    assert served == {**RULES, "surfaces": ["bed", "bench", "chair", "couch", "dining table", "toilet"],
                      "guess_categories": {"laptop": "laptop", "cell phone": "phone", "tv": "monitor"},
                      "retention_hours": SINGLE_RETENTION / 3600, "features": {"items": False}}
    fields = {"id", "marketplace", "source", "name", "rule", "quote", "applies_to", "url", "checked", "verified"}
    ids = [rule["id"] for rule in RULES["rules"]]
    assert len(set(ids)) == len(ids)
    for rule in RULES["rules"]:
        assert fields <= set(rule), rule["id"]
        assert rule["source"] in ("official", "reported")
        assert set(rule["applies_to"]) <= set(RULES["applies_to"])
        assert rule["quote"] is None or len(rule["quote"].split()) <= 15
        assert rule["url"].startswith("https://") and re.fullmatch(r"\d{4}-\d\d-\d\d", rule["checked"])
        if "contact" in rule["applies_to"]:
            assert rule["matches"] and set(rule["matches"]) <= set(RULES["patterns"])


def test_rules_say_whether_items_is_on(client, monkeypatch):
    monkeypatch.setenv("STUDIO_ITEMS", "1")
    assert client.get("/api/rules").json()["features"] == {"items": True}
    monkeypatch.setenv("STUDIO_ITEMS", "0")
    assert client.get("/api/rules").json()["features"] == {"items": False}


def found(text):
    return {name for name, pattern in RULES["patterns"].items() if re.search(pattern, text)}


def test_contact_details_are_recognised_by_their_shape():
    for text in ("Call 555-123-4567", "(555) 123-4567", "+1 555 123 4567", "555-1234"):
        assert found(text) == {"phone"}, text
    assert found("mail me@example.com") >= {"email"}
    assert found("see www.example.com") == {"web"}
    assert found("$40 firm") == {"price"}
    for text in ("16 GB RAM, 512 GB SSD", "A1419 2560x1440", "2019 1440 2560", "model 820-3302-A", "4032 x 3024",
                 "Included: keyboard, mouse, cable", "Battery 84%, 107 cycles"):
        assert found(text) == set(), text


def test_why_lines():
    """Every official rule says why it matters. Reports have one only as a seller tip; Amazon's has none."""
    for rule in RULES["rules"]:
        if rule["source"] == "official":
            assert rule.get("why", "").strip(), rule["id"]
    by_id = {rule["id"]: rule for rule in RULES["rules"]}
    assert by_id["facebook-contact-reported"]["why"].strip()
    assert "why" not in by_id["amazon-main-text-reported"]


def test_ebay_picture_policy_rules_warn_and_never_block():
    from backend.services.rules import warnings

    def ids(state, **kw):
        return {w["rule"] for w in warnings(state, "ebay", **kw)}

    text = {"id": "t", "text": "© Joe's Deals", "lines": ["© Joe's Deals"]}
    assert "ebay-watermark" in ids({"version": 1, "texts": [text]})
    for mark in ("Photo by Joe", "(c) 2026 Joe", "Copyright Joe", "made with PhotoApp", "WATERMARK"):
        assert "watermark" in found(mark) or mark == "WATERMARK", mark
    assert "watermark" not in found("Dell Latitude 7490 with charger")
    assert "ebay-min-size" in ids({"version": 1, "output": {"width": 480, "height": 300}})
    assert "ebay-min-size" not in ids({"version": 1, "output": {"width": 500, "height": 300}})
    assert "ebay-min-size" not in ids({"version": 1}), "the photo's own size isn't known here"
    collage = {"version": 1, "output": {"width": 400, "height": 400}, "layers": []}
    assert "ebay-min-size" in ids(collage, collage=True)
    # Nothing in a picture shows these: they are listed, never counted
    assert not {"ebay-stock-used", "ebay-placeholder"} & ids({"version": 1, "texts": [text]})


def test_why_lines_on_the_new_ebay_rules():
    for rule in RULES["rules"]:
        if rule["id"] in ("ebay-watermark", "ebay-min-size", "ebay-stock-used", "ebay-placeholder"):
            assert rule["source"] == "official" and rule["verified"] and rule["why"].strip()
            assert list(rule)[-1] == "why"


def test_no_ebay_save_ever_carries_a_mark(client, library):
    """A plain grey photo comes out plain grey from every eBay path: no logo, watermark or "made with"."""
    import io
    import zipfile

    import numpy as np
    from PIL import Image

    from backend.services import batch_work

    from .conftest import png

    grey = Image.new("RGB", (800, 600), (128, 128, 128))
    image_id = client.post("/api/upload", files={"files": ("g.png", png(grey))}).json()["images"][0]["image_id"]

    def plain(data, where):
        assert not any(m in data for m in (b"made with", b"Made with", b"Photoroom", b"watermark")), where
        pixels = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), int)
        assert np.abs(pixels - 128).max() <= 3, where

    edit = {"version": 1, "output": {"width": 1600, "height": 1600}, "background": {"kind": "color",
                                                                                    "color": "#808080"}}
    plain(client.post(f"/api/images/{image_id}/render", json={"state": edit, "format": "jpg"}).content, "edit")
    plain(client.post("/api/export", json={"image_id": image_id, "format": "jpg"}).content, "export")
    collage = {"version": 1, "output": {"width": 1600, "height": 1600}, "background": {"kind": "color",
                                                                                      "color": "#808080"},
               "layers": [{"id": "l", "photo": {"imageId": image_id},
                           "frame": {"x": 0, "y": 0, "width": 1, "height": 1}}]}
    collage_id = client.post("/api/collages", json={"state": collage}).json()["id"]
    made = client.post(f"/api/collages/{collage_id}/exports", json={"marketplace": "ebay", "safe": True}).json()
    assert batch_work.build_next_export(library)
    url = client.get(f"/api/collages/{collage_id}/exports/{made['id']}").json()["download_url"]
    plain(client.get(url).content, "collage")
    batch = client.post("/api/batches", json={"marketplaces": ["ebay"], "look": {"background": "#808080"}}).json()
    client.post(f"/api/batches/{batch['id']}/photos", files={"file": ("g.png", png(grey))}, data={"client_key": "g"})
    while batch_work.process_next_photo(library):
        pass
    export = client.post(f"/api/batches/{batch['id']}/exports", json={"marketplaces": ["ebay"]}).json()
    while batch_work.build_next_export(library):
        pass
    zipped = client.get(client.get(f"/api/batches/{batch['id']}/exports/{export['id']}").json()["download_url"])
    with zipfile.ZipFile(io.BytesIO(zipped.content)) as zf:
        plain(zf.read(zf.namelist()[0]), "batch")
