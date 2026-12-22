import re

from backend.services.library import SINGLE_RETENTION
from backend.services.rules import marketplace_rules

RULES = marketplace_rules()


def test_rules_are_served_and_complete(client):
    served = client.get("/api/rules").json()
    assert served == {**RULES, "surfaces": ["bed", "bench", "chair", "couch", "dining table", "toilet"],
                      "guess_categories": {"laptop": "laptop", "cell phone": "phone", "tv": "monitor"},
                      "retention_hours": SINGLE_RETENTION / 3600}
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
