"""The straight edge (edit version 4): a stroke paints only on its first point's side of a line."""
import numpy as np
import pytest
from PIL import Image

from backend.errors import ApiError
from backend.services.edit_state import read_edit_state
from backend.services.render import _stroke_mask

from .conftest import png, product_photo
from .test_safety import assert_error

SIZE = (400, 300)


def stroke(points, edge=None, size=0.05):
    s = {"mode": "erase", "size": size, "points": points}
    return {**s, "edge": edge} if edge is not None else s


def painted(s):
    """The stroke's mask over the whole photo, 0-255."""
    state = read_edit_state({"version": 4, "covers": [], "source": {"removeBackground": True, "cutoutRevision": 1},
                             "brush": [s]})
    mask, (left, top) = _stroke_mask(state.brush[0], SIZE)
    full = np.zeros((SIZE[1], SIZE[0]), np.uint8)
    full[top:top + mask.height, left:left + mask.width] = np.asarray(mask)
    return full


def test_a_stroke_across_a_line_stays_on_its_first_side():
    line = [0.5, 0, 0.5, 1]  # x = 200 px
    full = painted(stroke([0.25, 0.5, 0.75, 0.5], line))
    assert full[150, 100] == 255 and full[150, 199] == 255, "the first point's side"
    assert full[150, 201:].max() == 0, "nothing past the line, not even the brush's round end"
    free = painted(stroke([0.25, 0.5, 0.75, 0.5]))
    assert free[150, 300] == 255, "without an edge, as before"


def test_a_slanted_line_and_a_fat_brush():
    line = [0, 0, 1, 1]  # y = 0.75 x in pixels
    full = painted(stroke([0.2, 0.8, 0.8, 0.2], line, size=0.2))
    ys, xs = np.nonzero(full == 255)
    assert len(xs) and np.all(ys >= 0.75 * xs - 1), "only below the diagonal, where the stroke starts"


def test_a_first_point_on_the_line_means_no_clip():
    line = [0.5, 0, 0.5, 1]
    full = painted(stroke([0.5, 0.5, 0.75, 0.5], line))
    assert full[150, 290] == 255 and full[150, 195] == 255, "its round start crosses the line: not clipped"


def test_the_line_edge_is_smooth_like_the_brush():
    line = [0.50125, 0, 0.50125, 1]  # x = 200.5 px: through the middle of a pixel
    full = painted(stroke([0.25, 0.5, 0.75, 0.5], line))
    assert 0 < full[150, 200] < 255, "half a pixel: half covered"


@pytest.mark.parametrize("bad", [
    [0.5, 0.5, 0.5, 0.5], [0.5, 0.5, 0.50001, 0.5], [0, 0, 1], [0, 0, 1, float("nan")], [0, 0, 12, 1], ["a", 0, 1, 1],
])
def test_a_bad_edge_is_refused_not_dropped(bad):
    with pytest.raises(ApiError):
        read_edit_state({"version": 4, "covers": [], "brush": [stroke([0.1, 0.1, 0.2, 0.2], bad)]})


def test_an_edge_needs_version_4_and_version_5_is_unknown(client, upload):
    url = f"/api/images/{upload(png(product_photo()))}/edit"
    edged = {"covers": [], "brush": [stroke([0.1, 0.1, 0.2, 0.2], [0, 0, 1, 1])]}
    with pytest.raises(ApiError):  # never drawn without its line
        read_edit_state({**edged, "version": 3})
    assert_error(client.put(url, json={"state": {**edged, "version": 5}, "base_revision": 0}), 422,
                 "unknown_edit_version")
    assert client.put(url, json={"state": {**edged, "version": 4}, "base_revision": 0}).status_code == 200
    assert client.put(url, json={"state": {"version": 4, "covers": []}, "base_revision": 1}).status_code == 200


def test_an_older_app_cannot_save_over_straight_edges(client, upload):
    url = f"/api/images/{upload(png(product_photo()))}/edit"
    edged = {"version": 4, "covers": [], "brush": [stroke([0.1, 0.1, 0.2, 0.2], [0, 0, 1, 1])]}
    assert client.put(url, json={"state": edged, "base_revision": 0}).status_code == 200
    for older in ({"version": 3, "covers": []}, {"version": 2, "covers": []}):
        assert_error(client.put(url, json={"state": older, "base_revision": 1}), 409, "edges_would_be_lost")
    assert client.put(url, json={"state": None, "base_revision": 1}).status_code == 200, "deleting on purpose"


def test_nothing_wholly_past_any_line_in_the_shared_fixture():
    """The frontend's checks/straight-fixture.json (400 × 300): per stroke, no paint on a pixel whose centre is
    more than half a diagonal past its line. A pixel the line cuts may be soft in either renderer."""
    import json
    from pathlib import Path

    strokes = json.loads((Path(__file__).parent / "data" / "straight_edge.json").read_text())
    w, h = SIZE
    ys, xs = np.mgrid[0:h, 0:w] + 0.5
    for s in strokes:
        if "edge" not in s:
            continue
        ax, ay, bx, by = s["edge"][0] * w, s["edge"][1] * h, s["edge"][2] * w, s["edge"][3] * h
        length = np.hypot(bx - ax, by - ay)
        side = ((bx - ax) * (ys - ay) - (by - ay) * (xs - ax)) / length  # signed distance in px
        first = (bx - ax) * (s["points"][1] * h - ay) - (by - ay) * (s["points"][0] * w - ax)
        full = painted(s)
        if first == 0:
            continue  # no clip
        past = side < -0.71 if first > 0 else side > 0.71
        assert full[past].max(initial=0) == 0, s
        assert full[~past].max() == 255


def test_the_server_draws_the_shared_fixture_as_the_browser_does():
    """Against the browser's mask of the same 5 strokes (headless Chrome, render.ts's canvas steps), agreed with
    the frontend: never painted against unpainted (255 vs 0), and soft edges within 128 grey levels, at the lines
    (canvas clip blending differs) and along the brush's round edge (its own anti-aliasing) alike. What
    matters for privacy, nothing past a line, is the test above."""
    import json
    from pathlib import Path

    data = Path(__file__).parent / "data"
    strokes = json.loads((data / "straight_edge.json").read_text())
    browser = np.array(Image.open(Path(__file__).parent / "fixtures" / "straight_edge_browser.png").convert("L")).astype(int)
    server = np.zeros_like(browser)
    for s in strokes:
        server = np.maximum(server, painted(s))
    assert browser.shape == server.shape == (SIZE[1], SIZE[0])
    hard = ((server == 255) & (browser == 0)) | ((server == 0) & (browser == 255))
    assert hard.sum() == 0
    assert np.abs(server - browser).max() <= 128
