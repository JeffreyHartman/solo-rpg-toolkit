"""The `solo-ose-import` command: writes the rules library copy of an OSE booklet from the player's PDF."""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path

from ..harness.plugins.ose.rule_index import RULES
from ..harness.rulebook import default_rules_dir, section
from .layout import LayoutError, parse_pdftohtml
from .markdown import render
from .overrides import FILE as OVERRIDES_FILE
from .overrides import OverridesError, load_overrides
from .spec import SPECS, BookSpec, RefusedBookError, UnrecognisedBookError, recognise

__all__ = [
    "OseImportError", "RefusedPdfError", "Report", "UnrecognisedPdfError", "check_outside_git", "import_book", "main",
    "pdftohtml_extract", "stray_overrides",
]

PLUGIN = "ose"

Extractor = Callable[[Path], str]


class OseImportError(Exception):
    """Raised when the PDF cannot be read, is not a supported booklet, or the output folder is not allowed."""


class UnrecognisedPdfError(OseImportError):
    """Raised when a PDF is not one of the supported booklets."""


class RefusedPdfError(UnrecognisedPdfError):
    """Raised when a PDF is an OSE book that is not imported: a one-volume tome, or another printing of a booklet."""


@dataclass
class Report:
    spec: BookSpec
    path: Path
    found: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    unmatched: list[str] = field(default_factory=list)


def pdftohtml_extract(pdf: Path) -> str:
    """The `pdftohtml -xml` output of the whole PDF."""
    if shutil.which("pdftohtml") is None:
        raise OseImportError("pdftohtml not found; install poppler-utils")
    done = subprocess.run(
        ["pdftohtml", "-xml", "-i", "-q", "-enc", "UTF-8", "-stdout", str(pdf)],
        capture_output=True, text=True, encoding="utf-8",
    )
    if done.returncode != 0:
        raise OseImportError(f"pdftohtml failed: {done.stderr.strip()}")
    return done.stdout


def import_book(pdf: Path, library: Path, extract: Extractor, specs: tuple[BookSpec, ...] = SPECS) -> Report:
    """Writes the markdown of the booklet at `pdf` to `<library>/ose/<file>`, with the tables corrected by
    `<library>/ose/overrides.json`, and reports which rule index sections it holds."""
    try:
        pages = parse_pdftohtml(extract(pdf))
        spec = recognise(pages, specs)
    except RefusedBookError as exc:
        raise RefusedPdfError(f"{pdf.name}: {exc}") from exc
    except UnrecognisedBookError as exc:
        raise UnrecognisedPdfError(f"{pdf.name}: {exc}") from exc
    except LayoutError as exc:
        raise OseImportError(f"{pdf.name}: {exc}") from exc
    try:
        overrides = load_overrides(library / PLUGIN / OVERRIDES_FILE)
        text, unmatched = render(pages, spec, overrides.get(spec.file, []))
    except OverridesError as exc:
        raise OseImportError(str(exc)) from exc
    path = library / PLUGIN / spec.file
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    report = Report(spec, path, unmatched=unmatched)
    for key, rule in RULES.items():
        if rule.get("file") == spec.file:
            (report.found if section(text, rule["heading"], rule.get("pages")) is not None else report.missing).append(key)
    return report


def stray_overrides(library: Path, specs: tuple[BookSpec, ...] = SPECS) -> list[str]:
    """A report line for each key of the overrides file that names no booklet file of `specs`, so its overrides never apply."""
    try:
        overrides = load_overrides(library / PLUGIN / OVERRIDES_FILE)
    except OverridesError:
        return []
    files = {spec.file for spec in specs}
    return [f"overrides for {key} match no booklet file" for key in sorted(overrides) if key not in files]


def check_outside_git(folder: Path) -> None:
    """Raise `OseImportError` when `folder` is inside a git work tree, so book text never lands in a repository."""
    resolved = folder.resolve()
    for parent in (resolved, *resolved.parents):
        if (parent / ".git").exists():
            raise OseImportError(f"refusing to write inside a git work tree: {parent}")


def _pdfs(path: Path) -> list[Path]:
    """The PDFs in folder `path` and its subfolders, in name order."""
    return sorted(p for p in path.rglob("*") if p.suffix.lower() == ".pdf" and p.is_file())


def _summary(reports: list[Report]) -> list[str]:
    """The lines that count every rule index section that has a file. A section whose file was not written counts as missing."""
    files = {report.spec.file for report in reports}
    found = [key for report in reports for key in report.found]
    missing = [key for report in reports for key in report.missing]
    missing += [key for key, rule in RULES.items() if rule.get("file") and rule["file"] not in files]
    total = len(found) + len(missing)
    if not missing:
        return [f"All {total} rule index sections resolve, in {len(files)} files."]
    return [f"Found {len(found)} of {total} rule index sections in {len(files)} files; missing: {', '.join(missing)}"]


def main(
    argv: list[str] | None = None,
    extract: Extractor = pdftohtml_extract,
    env: Mapping[str, str] | None = None,
    home: Path | None = None,
) -> int:
    parser = argparse.ArgumentParser(
        prog="solo-ose-import",
        description="Write the rules library text of your Old-School Essentials booklets from your PDFs.",
    )
    parser.add_argument(
        "path", type=Path, nargs="+",
        help="a booklet PDF, or a folder that is searched with its subfolders for booklet PDFs",
    )
    parser.add_argument(
        "--out", type=Path,
        help="rules library folder (default: $XDG_DATA_HOME/solo-rpg-toolkit/rules); the text goes to <out>/ose/",
    )
    args = parser.parse_args(argv)
    env = os.environ if env is None else env
    home = Path.home() if home is None else home
    library = args.out or default_rules_dir(env, home)
    try:
        check_outside_git(library)
    except OseImportError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    failed = False
    reports: list[Report] = []
    refused: list[str] = []
    unrecognised: list[Path] = []
    for path in args.path:
        listed = path.is_dir()
        pdfs = _pdfs(path) if listed else [path]
        if listed and not pdfs:
            print(f"error: no PDF found in {path}", file=sys.stderr)
            failed = True
        for pdf in pdfs:
            try:
                if not pdf.is_file():
                    raise OseImportError(f"PDF not found: {pdf}")
                report = import_book(pdf, library, extract, SPECS)
            except UnrecognisedPdfError as exc:
                if not listed:
                    print(f"error: {exc}", file=sys.stderr)
                    failed = True
                elif isinstance(exc, RefusedPdfError):
                    refused.append(str(exc))
                else:
                    unrecognised.append(pdf)
                continue
            except OseImportError as exc:
                print(f"error: {exc}", file=sys.stderr)
                failed = True
                continue
            reports.append(report)
            total = len(report.found) + len(report.missing)
            print(f"{report.spec.file}: Found {len(report.found)} of {total} rule index sections, written to {report.path}")
            if report.missing:
                print(f"missing: {', '.join(report.missing)}", file=sys.stderr)
            if report.unmatched:
                print(f"{report.spec.file}: overrides that matched no table: {'; '.join(report.unmatched)}", file=sys.stderr)
    if reports:
        for line in stray_overrides(library, SPECS):
            print(line, file=sys.stderr)
    for line in refused:
        print(f"refused: {line}")
    if unrecognised:
        print("not recognised:")
        for pdf in unrecognised:
            print(f"  {pdf}")
    if len(reports) > 1:
        print("\n".join(_summary(reports)))
    return 2 if failed else 0
