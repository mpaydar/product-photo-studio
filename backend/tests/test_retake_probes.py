"""Backend 2's probes of retakes (two in a row, Undo between them, a photo retaken before pictures_gone, a slow
edit of the old picture saved after a retake): which picture's cutout stands for the photo."""
from .test_replace import _cut_out_photo, _replace, run_all
from .test_safety import assert_error


def _revisions(client, image):
    return client.get(f"/api/images/{image}/status").json()["version_revisions"]


def _undo(client, image, retake):
    res = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": retake["edit"]["revision"]})
    assert res.status_code == 200, res.text


def test_a_b_c_then_undo_shows_b_without_as_cutout(client, upload, library):
    image, _ = _cut_out_photo(client, upload, library)
    _replace(client, image, 0, (320, 240))
    assert _revisions(client, image) == {}
    c = _replace(client, image, 0, (300, 300)).json()
    _undo(client, image, c)
    assert _revisions(client, image) == {}, "B is shown; A's cutout stays hidden"


def test_an_undone_picture_stays_hidden_after_a_second_retake_and_undo(client, upload, library):
    image, a = _cut_out_photo(client, upload, library)
    b = _replace(client, image, 0, (320, 240)).json()
    client.post(f"/api/images/{image}/cutout")
    run_all(library)
    _undo(client, image, b)
    assert _revisions(client, image) == {"nobg": a}
    c = _replace(client, image, 0, (300, 300)).json()
    _undo(client, image, c)
    assert _revisions(client, image) == {"nobg": a}, "A is shown; B's cutout stays hidden"


def test_a_photo_retaken_before_the_update(client, upload, library):
    image, _ = _cut_out_photo(client, upload, library)
    _replace(client, image, 0, (320, 240))
    with library._tx() as db:
        db.execute("DELETE FROM pictures_gone")  # as the version before left it
    library.fill_pictures_gone()  # what starting this version does
    assert _revisions(client, image) == {}, "A's cutout doesn't stand for B"
    library.fill_pictures_gone()
    assert library._one("SELECT COUNT(*) n FROM pictures_gone")["n"] == 1, "once only"


def test_a_slow_edit_of_the_old_picture_finishing_after_the_retake_is_refused(client, upload, library):
    from backend.errors import ApiError
    import pytest

    image, a = _cut_out_photo(client, upload, library)
    old = library.image_path("local", image, "nobg").read_bytes()
    picture = library.picture(image)
    _replace(client, image, 0, (320, 240))
    for made in ({"made_from": a}, {"picture": picture}):  # an edit of cutout a; one of the original then
        with pytest.raises(ApiError) as refused:
            library.save_revision("local", image, "nobg", old, **made)  # what edge_jobs._run does at its end
        assert refused.value.code == "picture_changed"
    assert _revisions(client, image) == {}, "made from A, not saved as B's"
    # Made of the new picture: saved
    assert library.save_revision("local", image, "nobg", old, picture=library.picture(image)) > a


def test_undo_gives_the_earlier_picture_its_number_back(client, upload, library):
    image, _ = _cut_out_photo(client, upload, library)
    before = library.picture(image)
    retake = _replace(client, image, 0, (320, 240)).json()
    assert library.picture(image) != before
    _undo(client, image, retake)
    assert library.picture(image) == before
