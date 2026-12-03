"""Tests for `browse.list_folder`: the folder listing of the Books screen's browse dialog, which sends names only."""
import os

import pytest

from solo_roll.harness.browse import list_folder
from solo_roll.harness.errors import BookError


def test_a_listing_names_folders_and_pdfs_only_in_name_order(tmp_path):
    (tmp_path / "Zeta").mkdir()
    (tmp_path / "alpha").mkdir()
    (tmp_path / ".hidden").mkdir()
    (tmp_path / "Book.PDF").write_bytes(b"%PDF secret text")
    (tmp_path / "notes.txt").write_text("secret")
    (tmp_path / ".cache.pdf").write_text("x")

    listing = list_folder(str(tmp_path), home=tmp_path)

    assert listing == {
        "path": str(tmp_path), "parent": str(tmp_path.parent),
        "folders": ["alpha", "Zeta"], "pdfs": ["Book.PDF"], "truncated": False,
    }


def test_a_listing_sends_no_file_content(tmp_path):
    (tmp_path / "a.pdf").write_bytes(b"SECRET-CONTENT")

    assert "SECRET-CONTENT" not in repr(list_folder(str(tmp_path), home=tmp_path))


def test_an_empty_path_or_a_tilde_lists_home(tmp_path):
    (tmp_path / "Books").mkdir()

    assert list_folder("", home=tmp_path)["path"] == str(tmp_path)
    assert list_folder("~/Books", home=tmp_path)["path"] == str(tmp_path / "Books")


def test_the_root_folder_has_no_parent(tmp_path):
    assert list_folder("/", home=tmp_path)["parent"] is None


@pytest.mark.parametrize("make, path, message", [
    (lambda tmp: None, "missing", "No folder at"),
    (lambda tmp: (tmp / "a.pdf").write_text("x"), "a.pdf", "No folder at"),
    (lambda tmp: (tmp / "notes.txt").write_text("x"), "notes.txt", "No folder at"),
])
def test_a_path_that_is_no_folder_is_refused(tmp_path, make, path, message):
    make(tmp_path)

    with pytest.raises(BookError, match=message):
        list_folder(str(tmp_path / path), home=tmp_path)


def test_a_relative_path_is_refused(tmp_path):
    with pytest.raises(BookError, match="full path"):
        list_folder("some/folder", home=tmp_path)


@pytest.mark.skipif(os.geteuid() == 0, reason="root reads every folder")
def test_an_unreadable_folder_is_refused(tmp_path):
    locked = tmp_path / "locked"
    locked.mkdir()
    locked.chmod(0)
    try:
        with pytest.raises(BookError, match="Cannot read"):
            list_folder(str(locked), home=tmp_path)
    finally:
        locked.chmod(0o755)


def test_a_symlink_to_a_folder_lists_as_a_folder_and_a_broken_one_is_left_out(tmp_path):
    (tmp_path / "real").mkdir()
    (tmp_path / "link").symlink_to(tmp_path / "real")
    (tmp_path / "dead.pdf").symlink_to(tmp_path / "nowhere.pdf")

    listing = list_folder(str(tmp_path), home=tmp_path)

    assert listing["folders"] == ["link", "real"]
    assert listing["pdfs"] == []


def test_a_very_large_folder_is_cut_at_the_limit(tmp_path):
    for n in range(12):
        (tmp_path / f"{n:02}.pdf").write_text("x")

    listing = list_folder(str(tmp_path), home=tmp_path, limit=5)

    assert len(listing["pdfs"]) == 5
    assert listing["truncated"] is True


def test_dot_dot_in_a_path_is_resolved_before_the_listing(tmp_path):
    (tmp_path / "a").mkdir()

    assert list_folder(str(tmp_path / "a" / ".."), home=tmp_path)["path"] == str(tmp_path)
