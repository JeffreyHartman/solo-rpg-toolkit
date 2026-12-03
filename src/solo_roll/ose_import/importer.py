"""The OSE rows of the Books screen: a `books.BookImporter` for each set of booklets, Classic and Advanced Fantasy."""
from __future__ import annotations

import shutil
import subprocess
from collections.abc import Callable, Sequence
from datetime import date
from pathlib import Path

from ..harness.books import BookStatus, Detection, Found, ImportReport, Progress
from .cli import PLUGIN, OseImportError, check_outside_git, import_book, pdftohtml_extract, stray_overrides
from .layout import LayoutError, parse_pdftohtml
from .spec import (
    ADVANCED_CHARACTERS, ADVANCED_MAGIC, ADVANCED_MONSTERS, ADVANCED_TREASURES, ADVENTURES, CLASSIC_CHARACTERS,
    CLASSIC_MAGIC, CLASSIC_MONSTERS, CLASSIC_TREASURES, FRONT_PAGES, SPECS, BookSpec, RefusedBookError,
    UnrecognisedBookError, recognise_front,
)

__all__ = ["CLASSIC", "ADVANCED", "OseImporter", "pdfinfo_pages", "pdftohtml_front"]

CLASSIC = (ADVENTURES, CLASSIC_CHARACTERS, CLASSIC_MAGIC, CLASSIC_MONSTERS, CLASSIC_TREASURES)
ADVANCED = (ADVANCED_CHARACTERS, ADVANCED_MAGIC, ADVANCED_MONSTERS, ADVANCED_TREASURES)

FrontReader = Callable[[Path, int], str]
PageCounter = Callable[[Path], int]


def pdftohtml_front(pdf: Path, last: int) -> str:
    """The `pdftohtml -xml` output of pages 1 to `last` of the PDF."""
    if shutil.which("pdftohtml") is None:
        raise OseImportError("pdftohtml not found; install poppler-utils")
    done = subprocess.run(
        ["pdftohtml", "-xml", "-i", "-q", "-enc", "UTF-8", "-f", "1", "-l", str(last), "-stdout", str(pdf)],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    if done.returncode != 0:
        raise OseImportError(f"pdftohtml failed: {done.stderr.strip()}")
    return done.stdout


def pdfinfo_pages(pdf: Path) -> int:
    """The page count that `pdfinfo` reads from the PDF."""
    if shutil.which("pdfinfo") is None:
        raise OseImportError("pdfinfo not found; install poppler-utils")
    done = subprocess.run(["pdfinfo", str(pdf)], capture_output=True, text=True, errors="replace")
    for line in done.stdout.splitlines():
        fields = line.split()
        if fields[:1] == ["Pages:"] and len(fields) > 1 and fields[1].isdigit():
            return int(fields[1])
    raise OseImportError(f"pdfinfo found no page count: {done.stderr.strip()}")


class OseImporter:
    """Imports the booklets of one OSE set into `<rules_dir>/ose/`.

    A check reads the first pages of each PDF, and the page count only of one whose cover matches a booklet.
    """
    hidden = False

    def __init__(
        self,
        title: str,
        specs: Sequence[BookSpec],
        rules_dir: Path,
        extract: Callable[[Path], str] = pdftohtml_extract,
        read_front: FrontReader = pdftohtml_front,
        count_pages: PageCounter = pdfinfo_pages,
    ):
        self.title = title
        self._specs = tuple(specs)
        self._rules_dir = rules_dir
        self._extract = extract
        self._read_front = read_front
        self._count_pages = count_pages

    def detect(self, pdfs: Sequence[Path], progress: Progress) -> Detection:
        found: list[Found] = []
        unrecognised: list[Path] = []
        refused: list[str] = []
        for done, pdf in enumerate(pdfs, 1):
            try:
                front = parse_pdftohtml(self._read_front(pdf, FRONT_PAGES))
                spec = recognise_front(front, lambda pdf=pdf: self._count_pages(pdf), SPECS)
            except RefusedBookError as exc:
                refused.append(f"{pdf.name}: {exc}")
            except (UnrecognisedBookError, LayoutError, OseImportError):
                unrecognised.append(pdf)
            else:
                if spec in self._specs:
                    found.append(Found(spec.name, pdf))
                else:
                    unrecognised.append(pdf)
            progress(done, len(pdfs))
        return Detection(tuple(found), tuple(unrecognised), tuple(refused))

    def run(self, found: Sequence[Found], progress: Progress) -> ImportReport:
        try:
            check_outside_git(self._rules_dir)
        except OseImportError as exc:
            return ImportReport((str(exc),), False)
        lines: list[str] = []
        ok = True
        for done, book in enumerate(found, 1):
            try:
                report = import_book(book.pdf, self._rules_dir, self._extract, self._specs)
            except OseImportError as exc:
                lines.append(str(exc))
                ok = False
            else:
                total = len(report.found) + len(report.missing)
                line = f"{report.spec.name}: "
                line += f"found {len(report.found)} of {total} rule index sections, " if total else ""
                line += f"written to {report.path}"
                if report.missing:
                    line += f"; missing: {', '.join(report.missing)}"
                    ok = False
                lines.append(line)
                if report.unmatched:
                    lines.append(f"{report.spec.name}: overrides that matched no table: {'; '.join(report.unmatched)}")
                    ok = False
            progress(done, len(found))
        stray = stray_overrides(self._rules_dir, SPECS)
        return ImportReport(tuple(lines + stray), ok and not stray)

    def status(self) -> BookStatus:
        folder = self._rules_dir / PLUGIN
        files = [folder / s.file for s in self._specs if (folder / s.file).is_file()]
        newest = max((f.stat().st_mtime for f in files), default=None)
        return BookStatus(len(files), len(self._specs), date.fromtimestamp(newest).isoformat() if newest else None)

