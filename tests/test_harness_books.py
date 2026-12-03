"""Tests for `books.BookShelf`: the pick of each importer, its check, its import and its row on the Books screen.

The importer is the hidden `FakeImporter`, and every PDF is a small file that the test writes.
"""
from datetime import date
from pathlib import Path

import pytest

from solo_roll.harness.books import BookShelf
from solo_roll.harness.errors import BookError
from solo_roll.harness.plugins.fake import FakeImporter


def fake_pdf(path: Path, book: str | None = None) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(f"%FAKE {book}\n".encode() if book else b"%PDF-1.7\nnot a fake book\n")
    return path


def shelf(tmp_path: Path, show_hidden: bool = True) -> BookShelf:
    return BookShelf({"fake": FakeImporter(tmp_path / "rules")}, tmp_path / "config" / "harness.json", show_hidden)


def row(books: BookShelf) -> dict:
    return next(r for r in books.rows() if r["id"] == "fake")


def test_a_pick_survives_a_new_shelf_on_the_same_config(tmp_path):
    folder = tmp_path / "pdfs"
    folder.mkdir()
    shelf(tmp_path).choose("fake", [str(folder)])

    assert row(shelf(tmp_path))["pick"] == [str(folder)]


def test_a_hidden_importer_has_no_row_unless_the_shelf_shows_hidden_ones(tmp_path):
    assert shelf(tmp_path, show_hidden=False).rows() == []
    assert row(shelf(tmp_path))["title"] == "Fake Rules"


def test_a_check_lists_found_refused_and_unrecognised_pdfs_and_imports_nothing(tmp_path):
    folder = tmp_path / "pdfs"
    one = fake_pdf(folder / "book one.pdf", "fake.md")
    other = fake_pdf(folder / "deeper" / "notes.pdf")
    fake_pdf(folder / "tome.pdf", "refused")
    (folder / "readme.txt").write_text("not a pdf")
    books = shelf(tmp_path)
    books.choose("fake", [str(folder)])

    books.check("fake", lambda done, total: None)

    check = row(books)["check"]
    assert check["found"] == [{"book": "Fake Rules", "pdf": str(one)}]
    assert check["unrecognised"] == [str(other)]
    assert check["refused"] == ["tome.pdf: a fake book that this importer refuses"]
    assert row(books)["status"] == {"have": 0, "total": 2, "date": None}


def test_a_check_reports_progress_over_every_pdf_of_the_pick(tmp_path):
    folder = tmp_path / "pdfs"
    for n in range(3):
        fake_pdf(folder / f"{n}.pdf")
    books = shelf(tmp_path)
    books.choose("fake", [str(folder)])
    seen = []

    books.check("fake", lambda done, total: seen.append((done, total)))

    assert seen == [(0, 3), (1, 3), (2, 3), (3, 3)]


def test_a_pick_of_single_pdfs_checks_only_those(tmp_path):
    one = fake_pdf(tmp_path / "pdfs" / "a.pdf", "fake.md")
    fake_pdf(tmp_path / "pdfs" / "b.pdf", "fake-extra.md")
    books = shelf(tmp_path)
    books.choose("fake", [str(one)])

    assert [f.pdf for f in books.check("fake", lambda d, t: None).found] == [one]


def test_import_writes_the_found_books_and_the_row_shows_the_status_and_the_saved_report(tmp_path):
    folder = tmp_path / "pdfs"
    fake_pdf(folder / "a.pdf", "fake.md")
    books = shelf(tmp_path)
    books.choose("fake", [str(folder)])
    books.check("fake", lambda d, t: None)

    books.run_import("fake", lambda d, t: None)

    assert (tmp_path / "rules" / "fake" / "fake.md").is_file()
    after_restart = row(shelf(tmp_path))
    assert after_restart["status"]["have"] == 1 and after_restart["status"]["date"]
    assert after_restart["report"]["ok"] is True
    assert after_restart["report"]["lines"] == [f"Fake Rules: written to {tmp_path / 'rules' / 'fake' / 'fake.md'}"]


def test_a_missing_pick_shows_on_the_row_and_its_check_says_so(tmp_path):
    gone = tmp_path / "drive" / "OSE"
    gone.mkdir(parents=True)
    books = shelf(tmp_path)
    books.choose("fake", [str(gone)])
    gone.rmdir()

    assert row(books)["missing"] == [str(gone)]
    with pytest.raises(BookError, match="is not there"):
        books.check("fake", lambda d, t: None)


def test_import_of_a_pick_with_no_book_is_refused(tmp_path):
    fake_pdf(tmp_path / "pdfs" / "a.pdf")
    books = shelf(tmp_path)
    books.choose("fake", [str(tmp_path / "pdfs")])

    with pytest.raises(BookError, match="none of these books"):
        books.run_import("fake", lambda d, t: None)


@pytest.mark.parametrize("paths", [[], ["relative/folder"], [3]])
def test_a_pick_must_be_full_paths(tmp_path, paths):
    with pytest.raises(BookError):
        shelf(tmp_path).choose("fake", paths)


def test_a_hidden_importer_cannot_be_used_when_hidden_ones_are_not_shown(tmp_path):
    with pytest.raises(BookError, match="no importer"):
        shelf(tmp_path, show_hidden=False).choose("fake", [str(tmp_path)])


def test_the_browse_dialog_starts_in_the_folder_of_the_last_pick(tmp_path):
    pdf = fake_pdf(tmp_path / "pdfs" / "a.pdf")
    assert shelf(tmp_path).browse_start(tmp_path / "home") == str(tmp_path / "home")

    shelf(tmp_path).choose("fake", [str(pdf)])

    assert shelf(tmp_path).browse_start(tmp_path / "home") == str(tmp_path / "pdfs")


def test_the_browse_dialog_starts_at_home_when_the_last_pick_is_gone(tmp_path):
    folder = tmp_path / "pdfs"
    folder.mkdir()
    shelf(tmp_path).choose("fake", [str(folder)])
    folder.rmdir()

    assert shelf(tmp_path).browse_start(tmp_path / "home") == str(tmp_path / "home")


@pytest.mark.parametrize("make", [
    lambda tmp: tmp / "missing",
    lambda tmp: (tmp / "notes.txt", (tmp / "notes.txt").write_text("x"))[0],
])
def test_a_pick_must_be_folders_or_pdfs_that_exist(tmp_path, make):
    with pytest.raises(BookError, match="folders or PDFs"):
        shelf(tmp_path).choose("fake", [str(make(tmp_path))])
    assert row(shelf(tmp_path))["pick"] is None


def test_the_saved_report_carries_the_date_of_the_import(tmp_path):
    folder = tmp_path / "pdfs"
    fake_pdf(folder / "a.pdf", "fake.md")
    books = BookShelf(
        {"fake": FakeImporter(tmp_path / "rules")}, tmp_path / "config" / "harness.json", True,
        today=lambda: date(2026, 1, 2),
    )
    books.choose("fake", [str(folder)])

    books.run_import("fake", lambda d, t: None)

    assert row(books)["report"]["date"] == "2026-01-02"


def test_a_symlink_loop_in_a_picked_folder_does_not_hang_the_check(tmp_path):
    folder = tmp_path / "pdfs"
    fake_pdf(folder / "a.pdf", "fake.md")
    (folder / "loop").symlink_to(folder)
    books = shelf(tmp_path)
    books.choose("fake", [str(folder)])

    assert len(books.check("fake", lambda d, t: None).found) == 1
