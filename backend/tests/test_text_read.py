"""Reading text on labels and screens. The engine is stood in for by the lines it would return; with -m model,
RapidOCR reads drawn labels for real. Never the text of a covered line is kept."""
import json
import os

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


def test_find_ids_are_the_pictures_own(client, upload, library, ocr):
    """The app notes which finds a seller handled (studio.text.<key>): a retake's finds must not look handled,
    and after its Undo the earlier picture's ids come back as they were. A photo never retaken keeps c1, c2…"""
    from .test_replace import _replace

    image = upload(png(product_photo()))

    def ids():
        while batch_work.process_next_text(library, idle=True):
            pass
        return [c["id"] for c in client.get(f"/api/images/{image}/text").json()["cover"]]

    first = ids()
    assert first == ["c1", "c2", "c3", "c4"], "never retaken: unchanged"
    retake = _replace(client, image, 0).json()
    after = ids()
    assert after and not set(after) & set(first), "the new picture's finds are new"
    again = _replace(client, image, retake["edit"]["revision"]).json()
    assert not set(ids()) & (set(after) | set(first)), "and each retake's its own"
    undo = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": again["edit"]["revision"]})
    assert undo.status_code == 200, undo.text
    assert ids() == after, "Undo: the earlier picture's ids again"
