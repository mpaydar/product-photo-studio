"""Reading text on labels and screens. The engine is stood in for by the lines it would return; with -m model,
RapidOCR reads drawn labels for real. Never the text of a covered line is kept."""
import json
import os
import re

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from backend.services import activity, batch_work, model_process, text_read
from backend.services.text_read import analyse, keyed_hash, luhn_ok

from .conftest import png, product_photo
from .test_safety import assert_error

SECRET = b"k" * 32


def line(text, box, conf=0.95, height=None):
    return {"text": text, "conf": conf, "box": box, "line_height": height or (box[3] - box[1])}


LABEL = [
    line("DELL", [100, 40, 220, 80]),
    line("Model: P26S", [100, 100, 300, 120]),
    line("S/N: CN0K4X2D7486", [100, 130, 340, 150]),
    line("IMEI 490154203237518", [100, 160, 380, 180]),
    line("Alex's iPhone", [100, 190, 260, 210]),
    line("FCC ID: QDS-BRCM1080", [100, 220, 320, 240]),
    line("9412-389022", [100, 250, 220, 270], conf=0.4),
    line("Input 19.5V 3.34A", [100, 280, 300, 300]),
]


def test_a_label_gives_brand_model_and_covers_without_keeping_what_they_hide():
    result, hashes = analyse(LABEL, None, SECRET)
    assert result["brand"] == {"value": "Dell", "conf": 0.95}
    model = result["model"]
    assert model["value"] == "P26S" and model["keyed"] and model["suggest"] and model["source"] == "label"
    kinds = {c["kind"]: c for c in result["cover"]}
    assert set(kinds) == {"serial", "imei", "name", "serial-like"}
    assert all(kinds[k]["conf"] == "high" and kinds[k]["apply"] for k in ("serial", "imei", "name"))
    assert kinds["serial-like"]["conf"] == "medium" and not kinds["serial-like"]["apply"], "offered, not applied"
    pad = 0.15 * 20
    assert kinds["serial"]["box"] == [int(100 - pad), int(130 - pad), int(340 + pad), int(150 + pad)]
    text = json.dumps(result)
    for secret in ("CN0K4X2D7486", "490154203237518", "Alex", "9412-389022"):
        assert secret not in text, "a covered value is never kept"
    assert keyed_hash(SECRET, "cn0k4x2d7486") in hashes and keyed_hash(SECRET, "CN0K-4X2D-7486") in hashes
    assert keyed_hash(SECRET, "490154203237518") in hashes


def test_a_summary_and_where_text_could_not_be_read():
    result, _ = analyse(LABEL, None, SECRET)
    assert result["summary"] == {"lines": 7, "personal": True, "check_serials": True}, "a name; a serial-like line"
    assert result["unread"] == [], "one badly read line is not a region"
    blurry = [line("S/N C?0K", [400, 300, 520, 320], conf=0.2), line("IME? 49", [400, 326, 540, 346], conf=0.3),
              line("..", [900, 900, 920, 920], conf=0.1), line("x", [960, 900, 980, 920], conf=0.1),
              line("y", [940, 930, 960, 950], conf=0.2)]
    result, _ = analyse(LABEL + blurry, None, SECRET)
    assert result["unread"] == [{"box": [390, 290, 550, 356], "lines": 2}, {"box": [890, 890, 990, 960], "lines": 3}], \
        "largest first, padded by half a line; the lone badly read line on the label is not one"
    assert "C?0K" not in json.dumps(result), "never the text"
    result, _ = analyse([line("Hello there", [0, 0, 100, 20])], None, SECRET)
    assert result["summary"] == {"lines": 1, "personal": False, "check_serials": False}


def test_keys_and_values_on_a_screen():
    screen = [
        line("Name", [50, 50, 120, 70]), line("Sam's MacBook Pro", [400, 50, 600, 70]),
        line("Model Name", [50, 90, 170, 110]), line("MacBook Pro", [400, 90, 540, 110]),
        line("Serial Number", [50, 130, 200, 150]), line("C02XL0ABJGH5", [400, 130, 560, 150]),
        line("Wi-Fi Address", [50, 170, 200, 190]), line("3c:22:fb:11:22:33", [400, 170, 600, 190]),
        line("sam@example.com", [50, 210, 260, 230]),
    ]
    result, _ = analyse(screen, None, SECRET, screen=True)
    covered = sorted(c["box"][1] for c in result["cover"] if c["apply"])
    assert covered == [47, 127, 167, 207], "the name, serial, Wi-Fi address and email, each once"
    assert result["model"]["value"] == "MacBook Pro" and result["model"]["source"] == "screen"
    assert len(result["screen"]) == len(screen), "Hide screen covers every line"
    assert result["screen"][0]["box"] == [40, 40, 130, 80], "padded by half a line"


def test_what_is_not_offered_as_the_model():
    result, _ = analyse([line("MODEL AGB-OO1", [0, 0, 200, 20])], None, SECRET)
    assert result["model"]["value"] == "AGB-001" and result["model"]["corrected"] and not result["model"]["suggest"]
    result, _ = analyse([line("Model: P26S", [0, 0, 200, 20], conf=0.8)], None, SECRET)
    assert not result["model"]["suggest"], "below 0.90"
    result, _ = analyse([line("Model: P26S", [0, 0, 200, 20], conf=0.3)], None, SECRET)
    assert result["model"] is None and result["brand"] is None, "barely read"
    assert luhn_ok("490154203237518") and not luhn_ok("490154203237519")
    result, _ = analyse([line("123456789012345", [0, 0, 200, 20])], None, SECRET)
    assert result["cover"] == [], "15 digits without a valid check digit"
    result, _ = analyse([line("Call (555) 010-4477", [0, 0, 200, 20])], None, SECRET)
    assert result["cover"][0]["kind"] == "contact"


def test_a_windows_battery_report():
    report = [line("Battery report", [0, 0, 300, 30]),
              line("COMPUTER NAME", [0, 50, 160, 70]), line("DESKTOP-7QK2LMA", [300, 50, 480, 70]),
              line("REPORT TIME 2026-12-20", [0, 80, 300, 100]),
              line(r"C:\Users\alexj\battery-report.html", [0, 110, 420, 130]),
              line("SERIAL NUMBER 41167 2019/05/31", [0, 140, 400, 160])]
    result, _ = analyse(report, None, SECRET)
    covered = {c["box"][1]: c["kind"] for c in result["cover"] if c["apply"]}
    assert covered == {47: "name", 107: "name", 137: "serial"}
    assert "alexj" not in json.dumps(result) and "DESKTOP-7QK2LMA" not in json.dumps(result)


# --- through the API, with the engine stood in for


@pytest.fixture
def ocr(monkeypatch, library):
    monkeypatch.setattr(text_read, "OCR_DIR", "/stand-in")
    monkeypatch.setattr(activity, "ACTIVE_SECONDS", 0)  # tests' own requests aren't a seller (see below)
    seen = []

    def read_lines(rgb, turns, stop_when=None):
        seen.append(turns)
        return LABEL
    monkeypatch.setattr(text_read, "read_lines", read_lines)
    return seen


def test_off_without_ocr(client, upload):
    image_id = upload(png(product_photo()))
    assert client.get(f"/api/images/{image_id}/text").json()["status"] == "unavailable"
    assert_error(client.post(f"/api/images/{image_id}/text"), 503, "text_unavailable")


def test_a_seller_asks_and_it_is_read_first_and_thoroughly(client, upload, library, ocr):
    a, b = upload(png(product_photo())), upload(png(product_photo()))
    assert client.get(f"/api/images/{b}/text").json()["status"] == "none"
    assert client.post(f"/api/images/{b}/text").json()["status"] == "queued"
    assert batch_work.process_next_text(library, idle=False)
    assert ocr == [True], "with the turned reads"
    body = client.get(f"/api/images/{b}/text").json()
    assert body["status"] == "done" and body["model"]["value"] == "P26S" and len(body["cover"]) == 4
    assert not batch_work.process_next_text(library, idle=False), "nothing else was asked for"
    assert batch_work.process_next_text(library, idle=True) and ocr == [True, False], "the other, when idle"
    assert client.get(f"/api/images/{a}/text").json()["status"] == "done"
    assert not batch_work.process_next_text(library, idle=True), "every photo is read"


def test_a_retake_is_read_again(client, upload, library, ocr):
    image_id = upload(png(product_photo()))
    while batch_work.process_next_text(library, idle=True):
        pass
    photo = library._one("SELECT * FROM photos WHERE id = ?", image_id)
    path = library._path(photo["batch_id"], library._file_name(photo, "original"))
    Image.new("RGB", (120, 90), "white").save(path, format="PNG")
    os.utime(path, ns=(1, 1))
    assert client.get(f"/api/images/{image_id}/text").json()["status"] == "none"
    assert batch_work.process_next_text(library, idle=True)
    assert client.get(f"/api/images/{image_id}/text").json()["status"] == "done"


@pytest.mark.parametrize("same_stamp", [False, True])
def test_a_retake_through_the_app_drops_the_old_read(client, upload, library, ocr, monkeypatch, same_stamp):
    """The old photo's boxes and serial hashes never stand for the new one, even if the new file happened to get
    the same size and time stamp (a coarse clock): the read goes with the retake, and a fresh one runs."""
    image_id = upload(png(product_photo()))
    url = f"/api/images/{image_id}/text"
    assert client.post(url).status_code == 202 and batch_work.process_next_text(library, idle=False)
    old = client.get(url).json()
    assert old["status"] == "done" and old["cover"]
    if same_stamp:
        monkeypatch.setattr(library, "_text_source", lambda photo: (
            library._path(photo["batch_id"], library._file_name(photo, "original")), "same"))
        library._db.execute("UPDATE text_reads SET source = 'same'")
    res = client.post(f"/api/images/{image_id}/replace", files={"file": ("new.png", png(product_photo((320, 240))))},
                      data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    assert client.get(url).json()["status"] == "none", "not the old photo's boxes"
    assert library._one("SELECT COUNT(*) n FROM text_reads")["n"] == 0, "nor its serial hashes"
    monkeypatch.setattr(text_read, "read_lines", lambda rgb, turns, stop_when=None: [
        line("S/N: CN0K4X2D7499", [10, 10, 200, 30])])
    assert batch_work.process_next_text(library, idle=True)
    new = client.get(url).json()
    assert new["status"] == "done" and new["cover"] != old["cover"], "the new photo's own boxes"


def test_a_read_running_during_a_retake_is_stopped_and_not_kept(client, upload, library, ocr):
    image_id = upload(png(product_photo()))
    url = f"/api/images/{image_id}/text"
    client.post(url)
    claimed = library.claim_text(idle=False)
    assert claimed and claimed[0] == image_id
    client.post(f"/api/images/{image_id}/replace", files={"file": ("new.png", png(product_photo((320, 240))))},
                data={"base_revision": "0"})
    assert image_id in library.text_cancelled, "the running read stops"
    library.finish_text(image_id, claimed[2], {"cover": [[0, 0, 1, 1]]}, ["old"])  # it ended anyway
    assert client.get(url).json()["status"] == "none"
    assert library._one("SELECT COUNT(*) n FROM text_reads")["n"] == 0


def test_photos_waiting_for_a_cutout_go_first(client, upload, library, ocr):
    image_id = upload(png(product_photo()))
    client.post(f"/api/images/{image_id}/cutout")
    client.post(f"/api/images/{image_id}/text")
    assert batch_work.process_next_photo(library)
    assert ocr == [], "the cutout first"
    assert batch_work.process_next_photo(library) and ocr == [True]


def test_batch_photos_too(client, library, ocr):
    batch = client.post("/api/batches", json={}).json()["id"]
    res = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                      data={"client_key": "a"})
    photo = res.json()["id"]
    url = f"/api/batches/{batch}/photos/{photo}/text"
    assert client.post(url, json={"screen": True}).status_code == 202
    while batch_work.process_next_photo(library):
        pass
    body = client.get(url).json()
    assert body["status"] == "done" and len(body["screen"]) == len(LABEL)


def test_the_stored_read_keeps_no_covered_text(client, upload, library, ocr):
    image_id = upload(png(product_photo()))
    client.post(f"/api/images/{image_id}/text")
    batch_work.process_next_text(library, idle=False)
    row = library._one("SELECT * FROM text_reads WHERE photo_id = ?", image_id)
    stored = row["result"] + row["hashes"]
    assert "CN0K4X2D7486" not in stored and "490154203237518" not in stored and "Alex" not in stored
    assert (library.root / "text-secret").stat().st_mode & 0o077 == 0, "the key is the server's own"


# --- the real engine (moeserver: remote --real-models)


def _label(lines):
    font = ImageFont.truetype(str(_font()), 34)
    img = Image.new("RGB", (900, 60 + 60 * len(lines)), "white")
    draw = ImageDraw.Draw(img)
    for i, text in enumerate(lines):
        draw.text((40, 30 + 60 * i), text, fill="black", font=font)
    return np.asarray(img)


def _font():
    from backend.services.render import FONTS

    return sorted(FONTS.glob("*Regular*.ttf"))[0]


@pytest.mark.model
@pytest.mark.smoke
def test_the_real_engine_reads_a_drawn_label_and_the_mosaic_hides_it(tmp_path):
    if not os.environ.get("STUDIO_OCR_DIR"):
        pytest.skip("STUDIO_OCR_DIR is not set")
    text_read.OCR_DIR = os.environ["STUDIO_OCR_DIR"]
    from backend.services import model_worker

    rgb = _label(["DELL", "Model: P26S", "S/N: CN0K4X2D7486", "IMEI 356938035643800"])
    lines = json.loads(model_worker.execute("ocr", {"turns": False}, [rgb]).tobytes())
    result, hashes = analyse(lines, rgb, SECRET)
    assert result["brand"]["value"] == "Dell" and result["model"]["value"] == "P26S"
    assert {c["kind"] for c in result["cover"] if c["apply"]} >= {"serial", "imei"}

    from backend.services.edit_state import read_edit_state
    from backend.services.render import Sources, render

    h, w = rgb.shape[:2]
    covers = [{"x": c["box"][0] / w, "y": c["box"][1] / h, "width": (c["box"][2] - c["box"][0]) / w,
               "height": (c["box"][3] - c["box"][1]) / h, "style": "mosaic", "line": c["line_height"] / h}
              for c in result["cover"] if c["apply"]]
    Image.fromarray(rgb).save(tmp_path / "label.png")
    state = read_edit_state({"version": 3, "source": {"removeBackground": False}, "covers": covers})
    out = np.asarray(render(state, Sources(photo=tmp_path / "label.png")).convert("RGB"))
    again = json.loads(model_worker.execute("ocr", {"turns": False}, [out]).tobytes())
    read = " ".join(x["text"] for x in again if x["conf"] >= 0.5).replace(" ", "")
    assert "CN0K4X2D7486" not in read and "356938035643800" not in read and "P26S" in read


def test_idle_reads_wait_while_a_seller_is_active(client, upload, library, ocr, monkeypatch):
    monkeypatch.setattr(activity, "ACTIVE_SECONDS", 60)
    a = upload(png(product_photo()))
    assert not batch_work.process_next_text(library, idle=True), "the upload just now"
    client.post(f"/api/images/{a}/text")
    assert batch_work.process_next_text(library, idle=False), "what the seller asked for still goes"
    monkeypatch.setattr(activity, "_last", -1e9)
    b = upload(png(product_photo()))
    monkeypatch.setattr(activity, "_last", -1e9)
    for path in ("/api/images", f"/api/images/{b}/status", f"/api/images/{b}/text"):
        client.get(path)  # what an open app asks by itself
    client.get("/api/images", headers={"If-None-Match": '"x"'})
    assert not activity.seller_active()
    assert batch_work.process_next_text(library, idle=True)
    client.get(f"/api/images/{b}/listing")  # the seller opened something
    assert activity.seller_active()


def test_an_idle_read_gives_way_when_a_seller_comes_back(client, upload, library, ocr, monkeypatch):
    a = upload(png(product_photo()))
    monkeypatch.setattr(activity, "_last", -1e9)
    asked_to_stop = []

    def read_lines(rgb, turns, stop_when=None):
        assert stop_when is not None and not stop_when(), "an idle read can be stopped, and isn't yet"
        client.post(f"/api/images/{a}/cutout")  # the seller is back
        asked_to_stop.append(stop_when())
        raise model_process.Stopped
    monkeypatch.setattr(text_read, "read_lines", read_lines)
    assert batch_work.process_next_text(library, idle=True), "it hands back at once, for the cutout"
    assert asked_to_stop == [True]
    assert client.get(f"/api/images/{a}/text").json()["status"] == "none", "and will be read again later"


def test_a_read_the_seller_asked_for_is_never_stopped(client, upload, library, monkeypatch, ocr):
    a = upload(png(product_photo()))
    client.post(f"/api/images/{a}/text")
    given = []

    def read_lines(rgb, turns, stop_when=None):
        client.post(f"/api/images/{a}/cutout")  # the seller doing more meanwhile
        given.append(stop_when())
        return LABEL
    monkeypatch.setattr(text_read, "read_lines", read_lines)
    assert batch_work.process_next_text(library, idle=False)
    assert given == [False], "only their own Cancel stops it"


def test_turned_reads_can_be_switched_off(monkeypatch):
    from backend.services import fake_models

    sent = []

    def run(op, params, *arrays, stop_when=None):
        sent.append(params)
        return np.frombuffer(b"[]", np.uint8)
    monkeypatch.setattr(fake_models, "enabled", lambda: False)
    monkeypatch.setattr(model_process.models, "run", run)
    rgb = np.zeros((40, 60, 3), np.uint8)
    text_read.read_lines(rgb, turns=True)
    monkeypatch.setattr(text_read, "TURNS", False)
    text_read.read_lines(rgb, turns=True)
    assert sent == [{"turns": True}, {"turns": False}]


def test_a_seller_sees_how_long_their_read_will_take(client, upload, library, ocr, monkeypatch):
    monkeypatch.setattr(text_read, "READ_SECONDS", {False: 30.0, True: 75.0})
    monkeypatch.setattr(text_read, "_timed", set())
    a, b = upload(png(product_photo())), upload(png(product_photo()))
    assert "estimate_seconds" not in client.get(f"/api/images/{a}/text").json()
    client.post(f"/api/images/{a}/text")
    client.post(f"/api/images/{b}/text")
    assert client.get(f"/api/images/{a}/text").json()["estimate_seconds"] == 75
    assert client.get(f"/api/images/{b}/text").json()["estimate_seconds"] == 150, "one ahead, then its own"
    text_read.note_seconds(True, 40.0)
    assert client.get(f"/api/images/{b}/text").json()["estimate_seconds"] == 80, "as reads here really take"
    text_read.note_seconds(True, 60.0)
    assert text_read.expected_seconds(True) == pytest.approx(0.7 * 40 + 0.3 * 60)


def test_the_estimate_counts_down_while_it_runs(client, upload, library, ocr, monkeypatch):
    monkeypatch.setattr(text_read, "READ_SECONDS", {False: 30.0, True: 75.0})
    a = upload(png(product_photo()))
    client.post(f"/api/images/{a}/text")
    seen = []

    def read_lines(rgb, turns, stop_when=None):
        library._db.execute("UPDATE text_reads SET updated = updated - 20 WHERE photo_id = ?", (a,))
        seen.append(client.get(f"/api/images/{a}/text").json())
        return LABEL
    monkeypatch.setattr(text_read, "read_lines", read_lines)
    assert batch_work.process_next_text(library, idle=False)
    assert seen[0]["status"] == "running" and seen[0]["estimate_seconds"] == 55


def test_cancel_takes_a_read_out_of_line(client, upload, library, ocr):
    a = upload(png(product_photo()))
    client.post(f"/api/images/{a}/text")
    res = client.delete(f"/api/images/{a}/text")
    assert res.status_code == 200 and res.json()["status"] == "none"
    assert client.delete(f"/api/images/{a}/text").json()["status"] == "none", "again: nothing to do"
    assert batch_work.process_next_text(library, idle=False) is False, "nothing left to read for the seller"


def test_cancel_stops_a_running_read_and_keeps_nothing(client, upload, library, ocr, monkeypatch):
    a = upload(png(product_photo()))
    client.post(f"/api/images/{a}/text")
    stopped = []

    def read_lines(rgb, turns, stop_when=None):
        assert not stop_when(), "a read the seller asked for doesn't give way by itself"
        client.post(f"/api/images/{a}/cutout")
        assert not stop_when()
        assert client.delete(f"/api/images/{a}/text").json()["status"] == "none"
        stopped.append(stop_when())
        raise model_process.Stopped
    monkeypatch.setattr(text_read, "read_lines", read_lines)
    assert batch_work.process_next_text(library, idle=False)
    assert stopped == [True]
    assert client.get(f"/api/images/{a}/text").json()["status"] == "none"
    assert not library.text_cancelled


@pytest.mark.parametrize("text", ["No. 004732", "N 51836 27", "№ 1234567", "Nr. 4711-2209", "NO: 88213"])
def test_a_number_after_no_is_covered_as_a_serial(text):
    result, hashes = analyse([line(text, [10, 10, 200, 30])], None, b"k" * 32)
    assert [(c["kind"], c["conf"], c["apply"]) for c in result["cover"]] == [("serial", "high", True)], text
    assert len(hashes) == 1


def test_letters_then_a_long_number_are_offered_to_check():
    result, _ = analyse([line("Y 0274519", [10, 10, 200, 30])], None, b"k" * 32)
    assert [(c["kind"], c["conf"], c["apply"], c["why"]) for c in result["cover"]] == [
        ("serial-like", "medium", False, "check for serial numbers")]
    assert result["summary"]["check_serials"] is True, "the line says check, never clear"


@pytest.mark.parametrize("text", ["HAC-001", "E6430", "Model No. 004732", "Patent No. 1234567", "No. 12", "N 1234",
                                  "MADE IN CHINA", "Latitude E6430", "Model: P26S", "Input 19.5V 3.34A"])
def test_model_numbers_and_plain_words_are_left_alone(text):
    result, _ = analyse([line(text, [10, 10, 200, 30])], None, b"k" * 32)
    assert result["cover"] == [], text
    assert result["summary"]["check_serials"] is False


def test_the_model_itself_is_never_offered_as_a_serial():
    result, _ = analyse([line("Model: AB 123456", [10, 10, 300, 30]), line("AB 123456", [10, 40, 200, 60])],
                        None, b"k" * 32)
    assert result["model"] and result["model"]["value"] == "AB 123456"
    assert result["cover"] == []


# --- a key's value on part labels (the tester's made-up labels; serials made up)

def _cover_of(result, kind="serial"):
    return [c for c in result["cover"] if c["kind"] == kind and c["apply"]]


def _inside(inner, outer):
    return outer[0] <= inner[0] and outer[1] <= inner[1] and inner[2] <= outer[2] and inner[3] <= outer[3]


def test_a_serial_read_in_pieces_is_covered_whole_and_a_far_scrap_is_not_its_value():
    pieces = [line("SN", [100, 100, 130, 120]), line("31B7Z0", [136, 100, 220, 120]), line("Q88K24", [224, 100, 300, 120]),
              line("C", [700, 102, 712, 118], conf=0.13)]  # a scrap far right, past the label
    result, hashes = analyse(pieces, None, SECRET)
    (cover,) = _cover_of(result)
    assert _inside([100, 100, 300, 120], cover["box"]) and cover["box"][2] < 320, "the whole serial, not the scrap"
    assert keyed_hash(SECRET, "31B7Z0 Q88K24") in hashes


def test_the_key_and_the_start_of_the_serial_in_one_box():
    result, _ = analyse([line("S/N 5CG1", [100, 100, 190, 120]), line("234XYZ", [196, 100, 280, 120])], None, SECRET)
    (cover,) = _cover_of(result)
    assert _inside([100, 100, 280, 120], cover["box"])


@pytest.mark.parametrize("text", ["S/N5CG1234XYZ", "SN5CG1234XYZ"])
def test_a_key_stuck_to_its_value(text):
    result, _ = analyse([line(text, [100, 100, 300, 120])], None, SECRET)
    assert _cover_of(result), text


def test_a_chip_name_is_not_a_stuck_serial():
    result, _ = analyse([line("SN74LS00N", [100, 100, 300, 120])], None, SECRET)
    assert not _cover_of(result)


def test_the_value_below_its_key_when_nothing_is_beside_it():
    result, _ = analyse([line("Serial No.", [100, 100, 200, 120]), line("FS52X0193KQ7", [100, 128, 260, 148])], None, SECRET)
    (cover,) = _cover_of(result)
    assert _inside([100, 128, 260, 148], cover["box"])


def test_a_part_number_after_the_serial_stays_readable():
    label = [line("S/N: DG7A23K0041892", [100, 100, 330, 120]), line("P/N: DG-GX1660-6GD5", [360, 100, 600, 120]),
             line("PN: TR4-8G26-A01", [100, 70, 300, 90])]
    result, _ = analyse(label, None, SECRET)
    (cover,) = _cover_of(result)
    assert cover["box"][2] < 360 and cover["box"][1] > 85, "neither the part number beside it nor the one above"


def test_a_sideways_label_is_followed_along_its_text():
    # Read turned: the text runs up the photo. Key below, the serial above it on the same column
    key = {**line("S/N", [100, 300, 120, 340]), "quad": [[100, 340], [100, 300], [120, 300], [120, 340]]}
    value = {**line("7Q2K9X41M8", [100, 160, 120, 294]), "quad": [[100, 294], [100, 160], [120, 160], [120, 294]]}
    elsewhere = {**line("BRD-0012-X7", [300, 160, 320, 300]), "quad": [[300, 300], [300, 160], [320, 160], [320, 300]]}
    result, _ = analyse([key, value, elsewhere], None, SECRET)
    (cover,) = _cover_of(result)
    assert _inside([100, 160, 120, 340], cover["box"]) and cover["box"][2] < 300


def test_a_key_with_nothing_like_a_serial_says_check():
    result, _ = analyse([line("S/N", [100, 100, 130, 120])], None, SECRET)
    assert not _cover_of(result) and result["summary"]["check_serials"] is True


@pytest.mark.parametrize("key,value", [("Device name", "Moes laptop"), ("User name:", "John Smith"),
                                       ("Gamertag", "SilverFox"), ("Apple ID", "someone@example.com"),
                                       ("Account", "Jane Doe"), ("Password", "test-pass-1234"),
                                       ("Network name (SSID)", "HomeNet-Demo-5G")])
def test_names_and_accounts_are_covered_whatever_they_say(key, value):
    for value_box in ([300, 100, 460, 120], [100, 128, 260, 148]):  # beside it, or below it
        result, hashes = analyse([line(key, [100, 100, 220, 120]), line(value, value_box)], None, SECRET)
        covers = [c for c in result["cover"] if c["apply"] and c["kind"] in ("name", "contact")]
        assert covers and any(_inside(value_box, c["box"]) for c in covers), (key, value_box)


def test_a_rating_is_not_a_serial_but_a_code_ending_in_a_letter_is():
    assert not text_read.looks_like_serial("19.5V") and not text_read.looks_like_serial("5000mAh")
    assert text_read.looks_like_serial("CN0RT8K71233A")


@pytest.mark.parametrize("value", ["02:00:5E:10:00:3B", "02-00-5E-10-00-3B", "0200.5E10.003B", "O2:00:5E:10:00:3B",
                                   "02 : 00 : 5E : 10 : 00 : 3B"])
def test_a_mac_address_is_covered_whatever_its_key_says(value):
    """The tester's tablet About screen: "Bluetooth" alone beside the address, far right (made-up address)."""
    rows = [line("Bluetooth", [120, 595, 246, 615]), line(value, [1076, 596, 1320, 615])]
    result, hashes = analyse(rows, None, SECRET)
    assert len(result["cover"]) == 1
    (cover,) = _cover_of(result, "address")
    assert (cover["kind"], cover["conf"]) == ("address", "high") and _inside(rows[1]["box"], cover["box"])
    assert cover["box"][0] > 1000, "the key stays readable"
    assert result["summary"]["personal"] is True and len(hashes) == 1


@pytest.mark.parametrize("text", ["12:30:45", "10:24:36:48", "2026-12-24", "Input 19.5V 3.34A", "ABCD.EF01"])
def test_times_dates_and_ratings_are_not_mac_addresses(text):
    result, _ = analyse([line(text, [10, 10, 200, 30])], None, SECRET)
    assert result["cover"] == [], text


@pytest.mark.parametrize("text", ["TESTRAM 8GB 1Rx8 PC4-2666V", "16GB 2Rx8 PC4-2666V-SA1-11", "DDR4-3200 CL22",
                                  "8GB PC3L-12800S", "LPDDR5X-8533"])
def test_a_memory_modules_speed_is_not_offered_as_a_serial(text):
    """The tester's lab01: the RAM's title line had a hide suggestion for PC4-2666V."""
    result, _ = analyse([line(text, [10, 10, 400, 30])], None, SECRET)
    assert result["cover"] == [], text
    assert result["summary"]["check_serials"] is False


def test_a_screen_covers_the_value_far_right_not_its_key():
    screen = [line("Serial Number", [50, 880, 380, 930]), line("4X9QB2ZLM6", [730, 880, 1020, 930])]
    result, _ = analyse(screen, None, SECRET, screen=True)
    (cover,) = _cover_of(result)
    assert cover["box"][0] > 700


def _drawn_label(rows):
    font = ImageFont.truetype(str(_font()), 20)
    img = Image.new("RGB", (640, 220), (60, 60, 64))  # the photo around the label
    draw = ImageDraw.Draw(img)
    draw.rectangle([40, 30, 420, 190], fill=(244, 244, 240))
    for i, text in enumerate(rows):
        draw.text((60, 50 + 40 * i), text, fill="black", font=font)
    return np.asarray(img)


def test_the_unread_end_of_a_serial_is_covered_as_far_as_the_print_goes_but_not_off_the_label():
    rgb = _drawn_label(["P/N MX-16S32-B", "SN 31B7Z0Q88K24"])
    # The reader saw only the start of the row (as RapidOCR did on the tester's lab02)
    seen = [line("P/N MX-16S32-B", [58, 52, 230, 74]), line("SN 31B7Z0", [58, 92, 160, 114])]
    result, _ = analyse(seen, rgb, SECRET)
    (cover,) = _cover_of(result)
    end = int(np.nonzero((rgb[92:114, 160:420].min(axis=(0, 2)) < 100))[0].max()) + 160  # the print's real end
    assert cover["box"][2] >= end and cover["box"][2] <= 420 + 4, "the whole serial, and not past the label"
    assert cover["box"][1] > 74, "the part number above stays readable"


def test_a_key_whose_value_was_not_read_is_covered_along_its_print():
    rgb = _drawn_label(["S/N: 7Q2K9X41M8"])
    result, _ = analyse([line("S/N", [58, 52, 92, 74])], rgb, SECRET)
    (cover,) = _cover_of(result)
    end = int(np.nonzero((rgb[52:74, 92:420].min(axis=(0, 2)) < 100))[0].max()) + 92
    assert cover["box"][2] >= end and result["summary"]["check_serials"] is True


def test_a_barcode_cover_reaches_past_the_found_box_and_stays_in_the_photo(monkeypatch):
    monkeypatch.setattr(text_read, "barcodes", lambda rgb: [[10, 20, 210, 60], [0, 0, 100, 30]])
    rgb = np.full((100, 300, 3), 255, np.uint8)
    result, _ = analyse([], rgb, SECRET)
    first, second = [c["box"] for c in result["cover"] if c["kind"] == "barcode"]
    assert first == [0, 10, 220, 70], "25% of the shorter side (40 px) all round"
    assert second[:2] == [0, 0], "clipped at the photo's edge"
    assert result["summary"]["check_serials"] is True, "a barcode may not be wholly covered: check"


LABELS = os.environ.get("STUDIO_TEST_LABELS")  # the tester's 12 made-up part labels with truth.json and lines.json


@pytest.mark.skipif(not LABELS, reason="the tester's labels are not on this computer")
def test_the_testers_part_labels():
    """Every keyed serial is covered (95% of its box), no part number is hidden, and a bare serial is offered."""
    truth = json.load(open(os.path.join(LABELS, "truth.json")))
    lines = json.load(open(os.path.join(LABELS, "lines.json")))

    def share(a, b):
        ix = max(0, min(a[2], b[2]) - max(a[0], b[0]))
        iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
        return ix * iy / ((a[2] - a[0]) * (a[3] - a[1]))

    for t in [t for t in truth if t["file"] in lines and t["file"].startswith("lab")]:
        rgb = np.asarray(Image.open(os.path.join(LABELS, t["file"])).convert("RGB"))
        result, _ = analyse(lines[t["file"]]["lines"], rgb, SECRET)
        applied = [c["box"] for c in result["cover"] if c["apply"] and c["kind"] != "barcode"]
        offered = [c["box"] for c in result["cover"] if not c["apply"]]
        serial = next(ln for ln in t["lines"] if ln["role"] == "serial")
        keyed = text_read._key_in(serial["text"]) is not None
        if keyed:
            assert max(share(serial["box"], c) for c in applied) >= 0.9, t["file"]
        else:
            assert max(share(serial["box"], c) for c in offered) >= 0.4 and result["summary"]["check_serials"]
        for ln in t["lines"]:
            if ln["role"] == "part" and keyed:
                assert max([share(ln["box"], c) for c in applied] or [0]) < 0.3, (t["file"], ln["text"])


@pytest.mark.parametrize("key,value,kind", [("Device name", "Moes laptop", "name"),
                                            ("Serial Number", "F17XK2ABCDEF", "serial"),
                                            ("IMEI", "35 123456 789012 3", "imei")])
def test_a_value_far_right_on_a_screen_is_covered_without_hide_screen(key, value, kind):
    rows = [line(key, [50, 100, 170, 120]), line(value, [800 if kind == "name" else 740, 100, 1000, 120])]
    result, _ = analyse(rows, None, SECRET)  # screen=False: Hide serials and Save all don't say screen
    (cover,) = [c for c in result["cover"] if c["apply"] and c["kind"] == kind]
    assert _inside(rows[1]["box"], cover["box"]) and cover["box"][0] > 600, "the value, not the key's words"


def _ink(rows, which, size=20):
    """The pixels of row `which` alone, as drawn on _drawn_label."""
    font = ImageFont.truetype(str(_font()), size)
    img = Image.new("L", (640, 220), 0)
    ImageDraw.Draw(img).text((60, 50 + 40 * which), rows[which], fill=255, font=font)
    return np.argwhere(np.asarray(img) > 0)


def _all_under(points, covers):
    return all(any(c[0] <= x < c[2] and c[1] <= y < c[3] for c in covers) for y, x in points)


@pytest.mark.parametrize("seen", [
    [("S/N: 7Q2K9X41M8", 395)],                 # read whole
    [("S/N: 7Q2K", 150)],                       # the end left out
    [("S/N:", 100)],                            # only the key
    [("S/N:", 100), ("7Q2K", 150), ("X41M8", 320)],  # in pieces, a gap between
])
def test_every_printed_pixel_of_the_serial_is_covered(seen):
    rows = ["PN: TR4-8G26-A01", "S/N: 7Q2K9X41M8", "Made in Testland"]
    rgb = _drawn_label(rows)
    x = 58
    lines = [line(rows[0], [58, 52, 280, 74]), line(rows[2], [58, 132, 260, 154])]
    for text, x1 in seen:
        lines.append(line(text, [x, 92, x1, 114]))
        x = x1 + 10
    result, _ = analyse(lines, rgb, SECRET)
    covers = [c["box"] for c in result["cover"] if c["apply"] and c["kind"] == "serial"]
    assert covers and _all_under(_ink(rows, 1), covers), seen
    assert not any(_all_under(_ink(rows, r), covers) for r in (0, 2)), "the part number and the rest stay"


def test_a_tilted_label_says_check_since_its_print_isnt_followed():
    rows = ["S/N: 7Q2K9X41M8"]
    rgb = np.asarray(Image.fromarray(_drawn_label(rows)).rotate(15, expand=False, fillcolor=(60, 60, 64)))
    tilted = {**line("S/N: 7Q2K", [50, 60, 160, 110]), "quad": [[50, 90], [155, 62], [160, 82], [55, 110]]}
    result, _ = analyse([tilted], rgb, SECRET)
    assert _cover_of(result) and result["summary"]["check_serials"] is True


def test_a_part_number_a_few_px_from_the_serial_is_clipped_not_hidden():
    lines = [line("PN: BRD-0012-X7", [100, 80, 260, 98]), line("SN B12X7Q55029K3", [100, 96, 300, 120])]
    result, _ = analyse(lines, None, SECRET)
    (cover,) = _cover_of(result)
    assert cover["box"][1] >= 96 and _inside([100, 96, 300, 120], cover["box"])


def _scene(ink=(0, 0, 0), label=(244, 244, 240), text="SN 31B7Z0Q88K24"):
    font = ImageFont.truetype(str(_font()), 20)
    img = Image.new("RGB", (900, 220), (60, 60, 64))
    draw = ImageDraw.Draw(img)
    draw.rectangle([40, 30, 600, 190], fill=label)
    draw.text((60, 90), text, fill=ink, font=font)
    return np.asarray(img).copy(), lambda t: 60 + font.getlength(t)


def _hidden(result, start, end, y=(94, 112)):
    xs = np.arange(int(start), int(end))
    hid = np.zeros(len(xs), bool)
    for b in (c["box"] for c in result["cover"] if c["apply"]):
        if b[1] <= y[0] + 2 and b[3] >= y[1] - 2:
            hid |= (xs >= b[0]) & (xs < b[2])
    return hid.mean()


@pytest.mark.parametrize("case", ["grey on grey", "shadow edge"])
def test_a_serial_is_covered_whole_or_the_seller_is_told_to_check(case):
    rgb, w = _scene(ink=(90, 90, 90), label=(140, 140, 140)) if case == "grey on grey" else _scene()
    if case == "shadow edge":
        rgb[:, 190:] = (rgb[:, 190:] * 0.75).astype(np.uint8)
    seen = "SN 31B7Z0"
    result, _ = analyse([line(seen, [58, 92, int(w(seen)), 114])], rgb, SECRET)
    assert _hidden(result, w("SN "), w("SN 31B7Z0Q88K24")) == 1 or result["summary"]["check_serials"] is True
    if case == "grey on grey":
        assert result["summary"]["check_serials"] is True, "faint print: its end is never sure"


def test_a_slightly_tilted_row_says_check():
    rgb, w = _scene()
    tilted = {**line("SN 31B7Z0", [58, 90, int(w("SN 31B7Z0")), 116]),
              "quad": [[58, 92], [w("SN 31B7Z0"), 97], [w("SN 31B7Z0"), 117], [58, 112]]}  # about 3 degrees
    result, _ = analyse([tilted], rgb, SECRET)
    assert result["summary"]["check_serials"] is True


def test_a_part_number_whose_box_touches_the_serials_stays_readable():
    text = "SN 31B7Z0Q88K24 P/N 8842-A"
    rgb, w = _scene(text=text)
    serial_end = int(w("SN 31B7Z0Q88K24"))
    lines = [line("SN 31B7Z0Q88K24", [58, 92, serial_end + 6, 114]), line("P/N 8842-A", [serial_end + 4, 92, int(w(text)), 114])]
    result, _ = analyse(lines, rgb, SECRET)
    (cover,) = _cover_of(result)
    assert serial_end <= cover["box"][2] <= serial_end + 4


# --- the Mac tester's drawn cases (Akil, real reader): light print on dark screens and labels, spaced serials

def _drawn(pieces, size=(1400, 300), bg=(24, 24, 28), ink=(235, 235, 235), label=None):
    """pieces: (text, x, y), drawn at 20 px; label: a rectangle of its own colour under them. Returns the picture,
    the reader's lines (boxes as drawn) and each piece's printed pixels."""
    font = ImageFont.truetype(str(_font()), 20)
    img = Image.new("RGB", size, bg)
    draw = ImageDraw.Draw(img)
    if label:
        draw.rectangle(label[0], fill=label[1])
    lines, inks = [], []
    for text, x, y in pieces:
        draw.text((x, y), text, fill=ink, font=font)
        box = list(draw.textbbox((x, y), text, font=font))
        lines.append(line(text, box))
        mask = Image.new("L", size, 0)
        ImageDraw.Draw(mask).text((x, y), text, fill=255, font=font)
        inks.append(np.argwhere(np.asarray(mask) > 0))
    return np.asarray(img), lines, inks


@pytest.mark.parametrize("key, value, kind", [("Serial Number", "F17XK2ABCDEF", "serial"),
                                              ("Device name", "Moes Tablet", "name"),
                                              ("Wi-Fi name", "HomeNet-Demo", "name")])
def test_light_print_on_a_dark_screen_far_right_is_covered(key, value, kind):
    """The label grey is the screen's around each line, not the print's: white on black works like black on white."""
    rgb, lines, inks = _drawn([(key, 60, 100), (value, 1100, 100), ("Model name", 60, 150), ("Demo Tablet", 1100, 150)])
    result, _ = analyse(lines, rgb, SECRET)
    covers = [c["box"] for c in result["cover"] if c["apply"] and c["kind"] == kind]
    assert covers and _all_under(inks[1], covers), (key, result["cover"])
    assert not any(_all_under(inks[i], covers) for i in (0, 2, 3)), "the key and the row below stay readable"


def test_a_name_whose_far_value_isnt_on_its_screen_says_check_and_never_takes_the_row_below():
    """Far right past another panel: not the key's value, and the row below isn't either."""
    rgb, lines, inks = _drawn([("Device name", 60, 100), ("Moes Tablet", 1100, 100), ("Demo Tablet", 60, 125)],
                              label=([500, 0, 800, 300], (240, 240, 240)))
    assert text_read._key_values(lines[0], lines)[0]["below"], "the row below is below"
    result, _ = analyse(lines, rgb, SECRET)
    covers = [c["box"] for c in result["cover"] if c["apply"]]
    assert not covers or not _all_under(inks[2], covers), "the row below stays readable"
    assert result["summary"]["check_serials"] is True


@pytest.mark.parametrize("key", ["Wi-Fi name", "WiFi name", "Wi-Fi network", "WIFI NETWORK"])
def test_a_wifi_name_is_covered(key):
    rows = [line(key, [50, 100, 170, 120]), line("HomeNet-Demo-5G", [190, 100, 360, 120])]
    result, _ = analyse(rows, None, SECRET)
    assert [(c["kind"], c["apply"]) for c in result["cover"]] == [("name", True)], key


@pytest.mark.parametrize("read", [3, 2])
def test_a_serial_in_widely_spaced_pieces_is_covered_to_its_last_piece_and_says_check(read):
    """Key, then the serial in pieces about 1.9 line heights apart (past NEXT_GAP): the last piece is covered too,
    read or not, and the seller checks."""
    font = ImageFont.truetype(str(_font()), 20)
    x1 = 60 + int(font.getlength("S/N: "))
    top, bottom = font.getbbox("S/N: 7Q2K9X41M8")[1::2]
    x2 = x1 + int(font.getlength("7Q2K9X")) + int(1.9 * (bottom - top))
    pieces = [("S/N:", 60, 100), ("7Q2K9X", x1, 100), ("41M8", x2, 100)]
    rgb, lines, inks = _drawn(pieces, size=(640, 220), bg=(60, 60, 64), ink=(10, 10, 10),
                              label=([40, 70, 600, 160], (244, 244, 240)))
    result, _ = analyse(lines[:read], rgb, SECRET)
    covers = [c["box"] for c in result["cover"] if c["apply"] and c["kind"] == "serial"]
    assert covers and all(_all_under(ink, covers) for ink in inks[1:]), result["cover"]
    assert result["summary"]["check_serials"] is True


def test_sn_joined_to_the_first_of_spaced_pieces_white_on_black():
    rgb, lines, inks = _drawn([("SN47QJT 3KRW P2V6", 60, 100)], size=(640, 220), bg=(60, 60, 64),
                              label=([40, 70, 420, 160], (12, 12, 14)))
    result, _ = analyse(lines, rgb, SECRET)
    covers = [c["box"] for c in result["cover"] if c["apply"] and c["kind"] == "serial"]
    assert covers and _all_under(inks[0], covers), result["cover"]
    without, _ = analyse(lines, None, SECRET)
    assert [c["kind"] for c in without["cover"] if c["apply"]] == ["serial"]


@pytest.mark.parametrize("text", ["SN74LS00N", "SN75176", "SN74HC595N 16-DIP", "SN65HVD230"])
def test_chip_names_starting_sn_stay_readable(text):
    result, _ = analyse([line(text, [10, 10, 200, 30])], None, SECRET)
    assert [c for c in result["cover"] if c["apply"]] == [], text


@pytest.mark.parametrize("text, hidden", [("Part No. 4471-22", False), ("Item No. 55821", False),
                                          ("Cat. No. 12345", False), ("Catalog No. 778812", False),
                                          ("Lot No. 88213", False), ("Model No. 004732", False),
                                          ("No. 004732", True), ("№ 12345", True), ("Nr. 4711-22", True),
                                          ("Serial No. 004732", True), ("Order No. 5512345", True)])
def test_a_number_after_part_model_item_cat_or_lot_is_not_a_serial(text, hidden):
    result, _ = analyse([line(text, [10, 10, 260, 30])], None, SECRET)
    assert bool([c for c in result["cover"] if c["apply"]]) is hidden, (text, result["cover"])


ORDER_VALUES = ["48213377", "91AB3C001K7", "AB-20931177"]  # made up, from Moe's keys.py


@pytest.mark.parametrize("key", ["Order No.", "ORDER NO", "Order Number", "Order #", "Order ID"])
@pytest.mark.parametrize("value", ORDER_VALUES)
@pytest.mark.parametrize("one", [True, False], ids=["one line", "two pieces"])
def test_an_order_number_is_always_hidden(key, value, one):
    """A shipping label's order number is private, whatever it looks like and however it was read."""
    rows = [line(f"{key} {value}", [50, 100, 400, 124])] if one else [
        line(key, [50, 100, 160, 124]), line(value, [174, 100, 330, 124])]
    result, _ = analyse(rows, None, SECRET)
    covers = [c["box"] for c in result["cover"] if c["apply"]]
    assert any(_inside([174, 100, 330, 124], c) for c in covers), (key, value, result["cover"])  # the value


@pytest.mark.parametrize("key", ["Part No.", "Part Number", "Model No.", "Item No.", "Cat. No.", "Lot No."])
@pytest.mark.parametrize("value", ["48213377", "91AB3C001K7", "AB-20931177"])
def test_part_model_item_cat_and_lot_numbers_stay_readable(key, value):
    result, _ = analyse([line(f"{key} {value}", [50, 100, 400, 124])], None, SECRET)
    assert [c for c in result["cover"] if c["apply"]] == [], (key, value, result["cover"])


@pytest.mark.parametrize("text", ["Pre-order number one bestseller", "In order no parts are missing",
                                  "Money order no fee", "Re-order No. 3M-6200"])
def test_order_in_ordinary_words_and_a_reorder_part_number_stay_readable(text):
    """Moe's lines: a hyphen before it, or words after it without a digit, make it no order number's key."""
    result, _ = analyse([line(text, [50, 100, 400, 124])], None, SECRET)
    assert [c for c in result["cover"] if c["apply"]] == [], (text, result["cover"])
    assert result["summary"]["check_serials"] is False, text


def test_an_order_number_split_from_its_key_and_read_in_pieces_is_hidden():
    rows = [line("Order No.:", [50, 100, 160, 124]), line("4821", [174, 100, 230, 124]),
            line("3377", [238, 100, 290, 124])]
    result, _ = analyse(rows, None, SECRET)
    covers = [c["box"] for c in result["cover"] if c["apply"]]
    assert any(_inside([174, 100, 290, 124], c) for c in covers), result["cover"]


@pytest.mark.parametrize("key, value", [("Order No. (web)", "4471009"), ("Order No. Customer", "91AB3C001K7"),
                                        ("ORDER NO. (APP)", "AB-20931177")])
def test_an_order_numbers_label_word_or_bracket_doesnt_end_the_search(key, value):
    """Moe's cases (made up): the value in the next piece after a label's own word."""
    rows = [line(key, [50, 100, 230, 124]), line(value, [244, 100, 380, 124])]
    result, _ = analyse(rows, None, SECRET)
    assert any(_inside(rows[1]["box"], c["box"]) for c in result["cover"] if c["apply"]), (key, result["cover"])


def test_a_letters_only_order_number_in_its_keys_piece_is_hidden():
    result, _ = analyse([line("Order No. ABCQWE", [50, 100, 300, 124])], None, SECRET)
    assert [c["apply"] for c in result["cover"]] == [True], result["cover"]


@pytest.mark.parametrize("text", ["Money order no Fee", "Order no fee", "in order no (sic) parts", "Money order no FEES"])
def test_ordinary_words_after_order_no_still_stay_readable(text):
    result, _ = analyse([line(text, [50, 100, 400, 124])], None, SECRET)
    assert [c for c in result["cover"] if c["apply"]] == [], (text, result["cover"])
    assert result["summary"]["check_serials"] is False, text


# Moe's order lines, rounds 2 and 3 (made up): order numbers hidden, product names and plain words left alone

@pytest.mark.parametrize("rows", [
    [("ORDER NO REFUNDS", [50, 100, 300, 124])],
    [("Order ID Card", [50, 100, 250, 124])],
    [("ORDER NO MINIMUM", [50, 100, 300, 124]), ("Bose QC45", [50, 130, 200, 154])],
    [("ORDER NUMBER LABEL", [50, 100, 300, 124]), ("SONY WH-1000XM4", [314, 100, 520, 124])],
])
def test_words_and_product_names_after_order_stay_readable(rows):
    result, _ = analyse([line(text, box) for text, box in rows], None, SECRET)
    assert [c for c in result["cover"] if c["apply"]] == [], (rows, result["cover"])
    alone, _ = analyse([line(text, box) for text, box in rows[1:]], None, SECRET)
    assert result["summary"]["check_serials"] is alone["summary"]["check_serials"], "the order words add nothing"


@pytest.mark.parametrize("key, value", [("Order No. Customer", "Sony"), ("Order No. (web)", "Bose QC45"),
                                        ("Order No. Customer", "SONY WH-1000XM4"), ("Order # Shop", "Galaxy S23")])
def test_a_product_name_next_to_an_order_key_isnt_hidden_but_says_check(key, value):
    rgb, lines, inks = _drawn([(key, 60, 100), (value, 300, 100)], size=(700, 220), bg=(60, 60, 64),
                              ink=(10, 10, 10), label=([40, 70, 660, 160], (244, 244, 240)))
    result, _ = analyse(lines, rgb, SECRET)
    covers = [c["box"] for c in result["cover"] if c["apply"]]
    assert not covers or not _all_under(inks[1], covers), (key, value, result["cover"])
    assert result["summary"]["check_serials"] is True


def test_the_model_read_on_the_photo_isnt_an_order_number():
    rows = [line("Model: QC45X2", [50, 50, 250, 74]), line("Order No. Customer", [50, 100, 160, 124]),
            line("QC45X2", [174, 100, 260, 124])]
    result, _ = analyse(rows, None, SECRET)
    assert not any(_inside(rows[2]["box"], c["box"]) for c in result["cover"] if c["apply"]), result["cover"]


def test_an_order_number_split_after_its_first_part_is_hidden_whole():
    rows = [line("Order No. 4821", [50, 100, 220, 124]), line("3377", [230, 100, 282, 124])]
    result, _ = analyse(rows, None, SECRET)
    assert any(_inside([174, 100, 282, 124], c["box"]) for c in result["cover"] if c["apply"]), result["cover"]


# Moe's lines against live 8e97912 (made up): "|" the next piece, "/" the row below. A plain key keeps the live
# rule; after a word or bracket, only a value like an order number

ORDER_HIDDEN = ["Order No. | ABC-QWE", "Order No. ABCQWE", "Your order number is 4471009", "Order No. / Date 4471009 12-24",
                "Order No. (web) | 4471009", "Order No.: PO 4471009", "Order No. Customer | 91AB3C001K7",
                "Sales-Order No. 4471009", "E-Order No. 4471009", "- Order No. 4471009", "-Order No. 4471009",
                "Order No. (web shop) // 4471009", "Order No. | AB 4471 009", "Order No. | 4471 0098",
                "Order No. | 4471 | 0098", "Order No. // 4471 0098", "Order No. Customer | 113-4471009 2231884",
                "Order No. | 447", "Order No. | ABCQWE"]
ORDER_READABLE = ["Pre-order number 1 bestseller", "ORDER NO REFUNDS", "Order No Returns | Model WH-1000XM4",
                  "Order ID Card", "ORDER NUMBER LABEL | SONY WH-1000XM4", "ORDER NO MINIMUM // Bose QC45",
                  "Order No. Customer | Model WH-1000XM4", "Order No. Customer | Sony"]
ORDER_KEY = re.compile(r"^.*?(?:order\s*(?:no|number|id)\.?:?|order\s*#)(?:\s*(?:\([^)]*\)|Customer))?\s*", re.I)


def _order_card(spec):
    """The line drawn on a label as Moe wrote it: the pieces, the reader's lines, and the value's printed pixels
    (what follows the key and its word: the pieces after the first, or the rest of a lone piece)."""
    font = ImageFont.truetype(str(_font()), 20)
    pieces, x, y = [], 60, 90
    rows = spec.split(" // ")
    for r, row in enumerate(rows):
        x = 60
        for part in row.split(" | "):
            pieces.append((part, x, y + 34 * r))
            x += int(font.getlength(part)) + 16
    rgb, lines, inks = _drawn(pieces, size=(900, 220), bg=(60, 60, 64), ink=(10, 10, 10),
                              label=([40, 70, 860, 180], (244, 244, 240)))
    if len(pieces) > 1:
        value = np.concatenate(inks[1:])
    else:
        text, px, py = pieces[0]
        key = ORDER_KEY.match(text).group(0) if ORDER_KEY.match(text) else ""
        mask = Image.new("L", (900, 220), 0)
        ImageDraw.Draw(mask).text((px + font.getlength(key), py), text[len(key):], fill=255, font=font)
        value = np.argwhere(np.asarray(mask) > 0)
    return rgb, lines, value


@pytest.mark.parametrize("spec", ORDER_HIDDEN)
def test_moes_order_numbers_are_hidden(spec):
    rgb, lines, value = _order_card(spec)
    result, _ = analyse(lines, rgb, SECRET)
    covers = [c["box"] for c in result["cover"] if c["apply"]]
    assert covers and _all_under(value, covers), (spec, result["cover"])


@pytest.mark.parametrize("spec", ORDER_READABLE)
def test_moes_order_words_and_product_names_stay_readable(spec):
    rgb, lines, value = _order_card(spec)
    result, _ = analyse(lines, rgb, SECRET)
    covers = [c["box"] for c in result["cover"] if c["apply"]]
    assert not any(c[0] <= x < c[2] and c[1] <= y < c[3] for c in covers for y, x in value), (spec, result["cover"])


def read_all_idle(library):
    n = 0
    while batch_work.process_next_text(library, idle=True):
        n += 1
        assert n < 200, "the same photos again and again"
    return n


def test_when_idle_every_photo_is_read_not_only_the_newest_fifty(client, upload, library, ocr):
    images = [upload(png(product_photo((40, 30))), f"{n}.png") for n in range(60)]
    assert read_all_idle(library) == 60 and len(ocr) == 60, "each once"
    assert {client.get(f"/api/images/{i}/text").json()["status"] for i in images} == {"done"}
    assert read_all_idle(library) == 0


def test_photos_that_cannot_be_read_do_not_hold_up_the_others(client, upload, library, ocr, monkeypatch):
    """More of them than are looked at in one go, and newer than the rest: tried once each, or their file is missing."""
    older = [upload(png(product_photo((40, 30))), f"{n}.png") for n in range(3)]
    broken = [upload(png(product_photo((30, 40))), f"b{n}.png") for n in range(55)]
    missing = [upload(png(product_photo((30, 40))), f"m{n}.png") for n in range(55)]
    for image in missing:
        photo = library._one("SELECT * FROM photos WHERE id = ?", image)
        library._text_source(photo)[0].unlink()
    works, tried = text_read.read_lines, []

    def read_lines(rgb, turns, stop_when=None):
        if rgb.shape[0] > rgb.shape[1]:
            tried.append(turns)
            raise model_process.ModelFailed
        return works(rgb, turns, stop_when)
    monkeypatch.setattr(text_read, "read_lines", read_lines)
    assert read_all_idle(library) == 58
    assert [client.get(f"/api/images/{i}/text").json()["status"] for i in older] == ["done"] * 3
    assert client.get(f"/api/images/{broken[0]}/text").json()["status"] == "failed" and len(tried) == 55
    assert read_all_idle(library) == 0 and len(tried) == 55, "a lasting failure isn't tried again by itself"


def test_a_changed_photo_is_read_again_when_idle_after_those_never_read(client, upload, library, ocr):
    changed, new = upload(png(product_photo()), "a.png"), upload(png(product_photo()), "b.png")
    read_all_idle(library)
    for image in (changed, new):
        photo = library._one("SELECT * FROM photos WHERE id = ?", image)
        path = library._text_source(photo)[0]
        if image == changed:
            path.write_bytes(png(product_photo((50, 60))))
    with library._tx() as db:
        db.execute("DELETE FROM text_reads WHERE photo_id = ?", (new,))
    assert library.claim_text(idle=True)[0] == new
    assert library.claim_text(idle=True)[0] == changed
    assert library.claim_text(idle=True) is None
