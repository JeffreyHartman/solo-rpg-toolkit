"""The FlexTale row of the Books screen: a `books.BookImporter` for the QuickStart tables."""
from __future__ import annotations

from collections.abc import Sequence
from datetime import date
from pathlib import Path

from .flextale_import import (
    Extractor, FlextaleImportError, check_outside_git, import_flextale, is_quickstart, load_overrides,
    pdftotext_extract,
)
from .harness.books import BookStatus, Detection, Found, ImportReport, Progress

__all__ = ["FlextaleImporter", "BOOK"]

BOOK = "FlexTale QuickStart"
FIRST_PAGE = 23
LAST_PAGE = 65


class FlextaleImporter:
    """Imports the QuickStart tables into `<out_dir>/tables/quickstart/`.

    A check reads the text of the QuickStart pages of each PDF, so a PDF is recognised by its content and not its name.
    """
    title = BOOK
    hidden = False

    def __init__(self, out_dir: Path, extract: Extractor = pdftotext_extract):
        self._out_dir = out_dir
        self._extract = extract

    def detect(self, pdfs: Sequence[Path], progress: Progress) -> Detection:
        found: list[Found] = []
        unrecognised: list[Path] = []
        for done, pdf in enumerate(pdfs, 1):
            try:
                quickstart = is_quickstart(self._extract(pdf, "layout", FIRST_PAGE, LAST_PAGE))
            except FlextaleImportError:
                quickstart = False
            if quickstart and not found:
                found.append(Found(BOOK, pdf))
            else:
                unrecognised.append(pdf)
            progress(done, len(pdfs))
        return Detection(tuple(found), tuple(unrecognised))

    def run(self, found: Sequence[Found], progress: Progress) -> ImportReport:
        try:
            check_outside_git(self._out_dir)
            overrides_path = self._out_dir / "overrides.json"
            overrides = load_overrides(overrides_path) if overrides_path.is_file() else None
            result = import_flextale(found[0].pdf, self._out_dir, self._extract, FIRST_PAGE, LAST_PAGE, overrides)
        except FlextaleImportError as exc:
            return ImportReport((str(exc),), False)
        lines = [f"{BOOK}: {len(result.written)} tables written to {self._out_dir}"]
        lines += [f"skipped {name}: {reason}" for name, reason in result.skipped.items()]
        lines += [
            f"{name}: bands {', '.join(bands)} cannot be rolled for every context; add a 'set' override"
            for name, bands in result.flagged.items()
        ]
        progress(1, 1)
        return ImportReport(tuple(lines), not result.skipped)

    def status(self) -> BookStatus:
        files = list((self._out_dir / "tables" / "quickstart").glob("*.json"))
        newest = max((f.stat().st_mtime for f in files), default=None)
        return BookStatus(1 if files else 0, 1, date.fromtimestamp(newest).isoformat() if newest else None)
