"""WebSocket tests for the Books screen: the rows, the browse dialog, and a check and an import that run off the event loop.

The importer is the hidden `FakeImporter` or a slower stand-in, and every PDF is a small file that the test writes.
"""
import threading
from pathlib import Path

import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402

from solo_roll.harness.books import BookShelf, Detection  # noqa: E402
from solo_roll.harness.plugins.fake import FakeImporter  # noqa: E402
from solo_roll.harness.server import create_app  # noqa: E402


def fake_pdf(path: Path, book: str | None = None) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(f"%FAKE {book}\n".encode() if book else b"%PDF-1.7\n")
    return path


def client(tmp_path: Path, importer=None) -> TestClient:
    books = BookShelf({"fake": importer or FakeImporter(tmp_path / "rules")}, tmp_path / "harness.json", show_hidden=True)
    return TestClient(create_app(None, books=books, home=tmp_path))


def receive_until(ws, kind: str) -> tuple[dict, list[dict]]:
    """The first message of type `kind`, and every message before it."""
    seen = []
    while True:
        message = ws.receive_json()
        if message["type"] == kind:
            return message, seen
        seen.append(message)


def test_the_books_message_answers_with_the_rows_when_no_campaign_is_open(tmp_path):
    with client(tmp_path).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "books"})
        reply = ws.receive_json()

    assert reply["type"] == "books"
    assert [r["id"] for r in reply["importers"]] == ["fake"]
    assert reply["busy"] == {}


def test_browse_sends_the_folder_listing_and_starts_at_home(tmp_path):
    fake_pdf(tmp_path / "Book.pdf")
    with client(tmp_path).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "browse"})
        reply = ws.receive_json()

    assert reply["type"] == "folder"
    assert (reply["path"], reply["pdfs"]) == (str(tmp_path), ["Book.pdf"])


def test_browse_of_a_missing_folder_answers_with_its_error(tmp_path):
    with client(tmp_path).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "browse", "path": str(tmp_path / "gone")})
        reply = ws.receive_json()

    assert reply["type"] == "folder"
    assert reply["error"].startswith("No folder at")


def test_choose_saves_the_pick_and_checks_it_without_importing(tmp_path):
    fake_pdf(tmp_path / "pdfs" / "a.pdf", "fake.md")
    with client(tmp_path).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "choose_books", "importer": "fake", "paths": [str(tmp_path / "pdfs")]})
        busy, _ = receive_until(ws, "books")
        done, before = receive_until(ws, "books")

    assert busy["busy"] == {"fake": "check"}
    assert {"type": "book_progress", "importer": "fake", "step": "check", "done": 1, "total": 1} in before
    row = done["importers"][0]
    assert done["busy"] == {}
    assert row["pick"] == [str(tmp_path / "pdfs")]
    assert row["check"]["found"][0]["book"] == "Fake Rules"
    assert not (tmp_path / "rules").exists()


def test_import_books_imports_the_checked_books_and_sends_the_report(tmp_path):
    fake_pdf(tmp_path / "pdfs" / "a.pdf", "fake.md")
    with client(tmp_path).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "choose_books", "importer": "fake", "paths": [str(tmp_path / "pdfs")]})
        receive_until(ws, "books")
        receive_until(ws, "books")
        ws.send_json({"type": "import_books", "importer": "fake"})
        receive_until(ws, "books")
        done, _ = receive_until(ws, "books")

    row = done["importers"][0]
    assert row["report"]["ok"] is True
    assert row["status"]["have"] == 1
    assert (tmp_path / "rules" / "fake" / "fake.md").is_file()


def test_a_failed_check_puts_its_message_on_the_row(tmp_path):
    with client(tmp_path).websocket_connect("/ws") as ws:
        ws.receive_json()
        (tmp_path / "unmounted").mkdir()
        ws.send_json({"type": "choose_books", "importer": "fake", "paths": [str(tmp_path / "unmounted")]})
        receive_until(ws, "books")
        receive_until(ws, "books")
        (tmp_path / "unmounted").rmdir()
        ws.send_json({"type": "check_books", "importer": "fake"})
        receive_until(ws, "books")
        done, _ = receive_until(ws, "books")

    assert "is not there" in done["importers"][0]["error"]


def test_a_bad_pick_is_an_error_to_the_sender(tmp_path):
    with client(tmp_path).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "choose_books", "importer": "nobody", "paths": ["/x"]})
        reply = ws.receive_json()

    assert reply == {"type": "error", "message": "no importer 'nobody'"}


class WaitingImporter(FakeImporter):
    """A check that waits for the test to let it go, so the test can talk to the server while the check runs."""

    def __init__(self, rules_dir: Path):
        super().__init__(rules_dir)
        self.release = threading.Event()

    def detect(self, pdfs, progress) -> Detection:
        assert self.release.wait(10), "the test did not release the check"
        return super().detect(pdfs, progress)


def test_the_server_answers_while_a_check_runs_and_refuses_a_second_one(tmp_path):
    fake_pdf(tmp_path / "pdfs" / "a.pdf", "fake.md")
    importer = WaitingImporter(tmp_path / "rules")
    with client(tmp_path, importer).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "choose_books", "importer": "fake", "paths": [str(tmp_path / "pdfs")]})
        receive_until(ws, "books")
        ws.send_json({"type": "browse", "path": str(tmp_path)})
        listing, _ = receive_until(ws, "folder")
        ws.send_json({"type": "import_books", "importer": "fake"})
        refusal, _ = receive_until(ws, "error")
        importer.release.set()
        done, _ = receive_until(ws, "books")

    assert listing["folders"] == ["pdfs"]
    assert "busy" in refusal["message"]
    assert done["importers"][0]["check"]["found"]


def test_with_no_book_shelf_the_books_messages_are_errors(tmp_path):
    with TestClient(create_app(None)).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "books"})
        assert ws.receive_json()["type"] == "error"
