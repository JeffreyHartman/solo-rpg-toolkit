"""The Books screen on the server: the book importers, the player's pick for each, its check and its import.

A `BookImporter` turns the player's own PDFs into local data (a book import, ADR 0008). The shelf lists the
PDFs of a pick and hands them to the importer, so an importer never walks a folder. Picks and the report of
the last import are saved in the user config (`userconfig.py`), so they survive a restart.
"""
from __future__ import annotations

import os
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any, Protocol

from .errors import BookError
from .userconfig import save_value, saved_value

__all__ = ["BookImporter", "BookShelf", "BookStatus", "Detection", "Found", "ImportReport", "Progress", "is_pdf_name", "pick_pdfs"]

Progress = Callable[[int, int], None]
"""Called with (done, total) as a check or an import works through the PDFs."""

BOOKS_KEY = "books"
BROWSE_KEY = "browse"


@dataclass(frozen=True)
class Found:
    """One PDF that an importer recognised, with the name of the book it is."""
    book: str
    pdf: Path


@dataclass(frozen=True)
class Detection:
    """What a check of a pick found: the books, the PDFs that are no book of the importer, and the refusals."""
    found: tuple[Found, ...] = ()
    unrecognised: tuple[Path, ...] = ()
    refused: tuple[str, ...] = ()


@dataclass(frozen=True)
class BookStatus:
    """How many of the importer's books are imported, and the date of the newest import, or None."""
    have: int
    total: int
    date: str | None = None

    @classmethod
    def of_files(cls, files: Sequence[Path], total: int) -> BookStatus:
        """The status of an importer whose output is `files`, those of its `total` books that exist."""
        newest = max((f.stat().st_mtime for f in files), default=None)
        return cls(len(files), total, date.fromtimestamp(newest).isoformat() if newest else None)


@dataclass(frozen=True)
class ImportReport:
    lines: tuple[str, ...]
    ok: bool


class BookImporter(Protocol):
    """One row of the Books screen. The importer knows where its output goes."""

    title: str
    hidden: bool
    """A hidden importer, such as the test one, has a row only when the shelf shows hidden importers."""

    def detect(self, pdfs: Sequence[Path], progress: Progress) -> Detection:
        """Recognise the books among `pdfs` without importing any. Call `progress` after each PDF."""

    def run(self, found: Sequence[Found], progress: Progress) -> ImportReport:
        """Import the books of `found`, which `detect` returned. Call `progress` after each one."""

    def status(self) -> BookStatus:
        """What is imported now, read from the importer's output."""


def pick_pdfs(pick: Sequence[str]) -> list[Path]:
    """The PDFs of a pick: each PDF it names, and every PDF in each folder it names and their subfolders.

    Symlinked folders are not followed, so a link loop cannot hang the walk. Hidden files and folders are left out.
    """
    pdfs: list[Path] = []
    for entry in pick:
        path = Path(entry)
        if path.is_dir():
            for root, folders, files in os.walk(path):
                folders[:] = sorted(f for f in folders if not f.startswith("."))
                pdfs.extend(Path(root) / f for f in sorted(files) if is_pdf_name(f))
        elif path.is_file() and is_pdf_name(path.name):
            pdfs.append(path)
    return pdfs


def is_pdf_name(name: str) -> bool:
    """Whether a file name is a PDF that a pick holds: a `.pdf` name that is not hidden."""
    return name.lower().endswith(".pdf") and not name.startswith(".")


class BookShelf:
    def __init__(
        self, importers: Mapping[str, BookImporter], config: Path, show_hidden: bool = False,
        today: Callable[[], date] = date.today,
    ):
        self._importers = importers
        self._today = today
        self._config = config
        self._show_hidden = show_hidden
        self._checks: dict[str, Detection] = {}

    def ids(self) -> list[str]:
        """The ids of the shown importers."""
        return [i for i, importer in self._importers.items() if self._show_hidden or not importer.hidden]

    def rows(self) -> list[dict[str, Any]]:
        """One row for each shown importer: `{id, title, status, pick, missing, check, report}`.

        `missing` lists the paths of the pick that are not there, for example on a drive that is not mounted.
        `check` is the latest check of this server, or None; `report` is the saved report of the last import.
        """
        rows = []
        for importer_id in self.ids():
            importer = self._importers[importer_id]
            saved = self._saved(importer_id)
            pick = saved.get("pick")
            check = self._checks.get(importer_id)
            rows.append({
                "id": importer_id,
                "title": importer.title,
                "status": vars(importer.status()),
                "pick": pick,
                "missing": [p for p in pick or [] if not Path(p).exists()],
                "check": _check_payload(check) if check is not None else None,
                "report": saved.get("report"),
            })
        return rows

    def choose(self, importer_id: str, paths: Sequence[str]) -> None:
        """Save `paths`, absolute paths of folders or PDFs, as the pick of the importer, and forget its last check."""
        self._importer(importer_id)
        if not paths or not all(isinstance(p, str) and _pickable(Path(p)) for p in paths):
            raise BookError("a pick is one or more full paths of folders or PDFs")
        self._save(importer_id, pick=list(paths))
        self._checks.pop(importer_id, None)
        first = Path(paths[0])
        save_value(self._config, BROWSE_KEY, str(first if first.is_dir() else first.parent))

    def check(self, importer_id: str, progress: Progress) -> Detection:
        """Recognise the books of the saved pick, and keep the result for `run_import`. Nothing is imported."""
        importer = self._importer(importer_id)
        pick = self._saved(importer_id).get("pick")
        if not pick:
            raise BookError("Choose a folder or PDFs first.")
        missing = [p for p in pick if not Path(p).exists()]
        if missing:
            raise BookError(f"{missing[0]} is not there. Is the drive mounted?")
        pdfs = pick_pdfs(pick)
        progress(0, len(pdfs))
        detection = importer.detect(pdfs, progress)
        self._checks[importer_id] = detection
        return detection

    def run_import(self, importer_id: str, progress: Progress) -> ImportReport:
        """Import the books that the latest check found, checking the pick first when this server has not, and save the report."""
        importer = self._importer(importer_id)
        detection = self._checks.get(importer_id) or self.check(importer_id, lambda done, total: None)
        if not detection.found:
            raise BookError("The pick holds none of these books. Choose another folder.")
        progress(0, len(detection.found))
        report = importer.run(detection.found, progress)
        self._save(importer_id, report={"date": self._today().isoformat(), "lines": list(report.lines), "ok": report.ok})
        return report

    def browse_start(self, home: Path) -> str:
        """The folder the browse dialog opens first: the folder of the last pick while it exists, else `home`."""
        last = saved_value(self._config, BROWSE_KEY)
        return last if isinstance(last, str) and last and Path(last).is_dir() else str(home)

    def _importer(self, importer_id: str) -> BookImporter:
        if importer_id not in self.ids():
            raise BookError(f"no importer {importer_id!r}")
        return self._importers[importer_id]

    def _saved(self, importer_id: str) -> dict[str, Any]:
        books = saved_value(self._config, BOOKS_KEY)
        saved = books.get(importer_id) if isinstance(books, dict) else None
        return saved if isinstance(saved, dict) else {}

    def _save(self, importer_id: str, **changes: Any) -> None:
        books = saved_value(self._config, BOOKS_KEY)
        books = books if isinstance(books, dict) else {}
        books[importer_id] = {**self._saved(importer_id), **changes}
        save_value(self._config, BOOKS_KEY, books)


def _pickable(path: Path) -> bool:
    return path.is_absolute() and (path.is_dir() or (path.is_file() and is_pdf_name(path.name)))


def _check_payload(detection: Detection) -> dict[str, Any]:
    return {
        "found": [{"book": f.book, "pdf": str(f.pdf)} for f in detection.found],
        "unrecognised": [str(p) for p in detection.unrecognised],
        "refused": list(detection.refused),
    }
