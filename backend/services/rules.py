"""Which marketplace rules a picture would break. Notes only: nothing is ever refused over them."""
import json
import re
from collections import Counter
from functools import lru_cache
from pathlib import Path

RULES_FILE = Path(__file__).parents[1] / "rules" / "marketplaces.json"
SURFACES_FILE = Path(__file__).parents[1] / "rules" / "surfaces.json"
GUESS_FILE = Path(__file__).parents[1] / "rules" / "guess_categories.json"


@lru_cache(maxsize=1)
def marketplace_rules() -> dict:
    return json.loads(RULES_FILE.read_text())


@lru_cache(maxsize=1)
def surfaces() -> frozenset[str]:
    """What things stand on, shared with the live camera."""
    return frozenset(json.loads(SURFACES_FILE.read_text())["surfaces"])


@lru_cache(maxsize=1)
def guess_categories() -> dict[str, str]:
    """Detector class name to listing category, shared with the client."""
    return json.loads(GUESS_FILE.read_text())["categories"]


def _contact(lines: list[str]) -> set[str]:
    patterns = marketplace_rules()["patterns"]
    text = "\n".join(lines)
    return {name for name, pattern in patterns.items() if re.search(pattern, text)}


def _found_in_edit(state: dict) -> Counter:
    """What a single photo's saved edit contains that rules talk about."""
    found: Counter = Counter()
    for text in state.get("texts") or []:
        found["text"] += 1
        for kind in _contact(text.get("lines") or [text.get("text", "")]):
            found["contact:" + kind] += 1
    return found


def _found_in_collage(state: dict) -> Counter:
    found: Counter = Counter()
    background = (state.get("background") or {}).get("color", "#ffffff").lower()
    for layer in state.get("layers") or []:
        edit = layer.get("edit") or {}
        if layer.get("label"):
            found["label"] += 1
            for kind in _contact(layer["label"].get("lines") or []):
                found["contact:" + kind] += 1
        own = edit.get("background") or {}
        cut = (edit.get("source") or {}).get("removeBackground", False)
        if cut and own.get("kind", "transparent") != "transparent" and own.get("color", "").lower() != background:
            found["frame"] += 1
        if layer.get("kind") == "screenshot" and not edit.get("covers"):
            found["screenshot"] += 1
    found.update(_found_in_edit({"texts": state.get("texts")}))
    return found


def warnings(state: dict, marketplace: str, collage: bool = False) -> list[dict]:
    """One entry per broken rule: {"rule", "count"}, where count is how many things in the picture break it."""
    found = _found_in_collage(state) if collage else _found_in_edit(state)
    result = []
    for rule in marketplace_rules()["rules"]:
        if rule["marketplace"] != marketplace:
            continue
        count = 0
        for what in rule["applies_to"]:
            if what == "contact":
                count += sum(found["contact:" + kind] for kind in rule.get("matches", []))
            elif what not in ("main", "small", "listed"):  # "listed": nothing in a picture shows it
                count += found[what]
            elif what == "small":  # the saved size, when the picture has one (else the photo's own, unknown here)
                output = state.get("output") or {}
                longest = max(output.get("width") or 0, output.get("height") or 0)
                count += bool(longest) and longest < rule["min_side"]
        if count:
            result.append({"rule": rule["id"], "count": count})
    return result


def ebay_safe(state: dict, collage: bool = False) -> dict:
    """The same picture without added text, labels and coloured panels. Covers always stay."""
    state = json.loads(json.dumps(state))
    state["texts"] = []
    if "measures" in state:
        state["measures"] = []  # sizes are added text too
    if collage:
        background = (state.get("background") or {}).get("color", "#ffffff").lower()
        for layer in state.get("layers") or []:
            layer["label"] = None
            edit = layer.get("edit") or {}
            own = edit.get("background") or {}
            if (edit.get("source") or {}).get("removeBackground") and own.get("kind", "transparent") != "transparent" \
                    and own.get("color", "").lower() != background:
                edit["background"] = {"kind": "transparent"}
    return state
