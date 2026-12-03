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
from .spec import SPECS, BookSpec, UnrecognisedBookError, recognise

__all__ = ["OseImportError", "Report", "import_book", "main", "pdftohtml_extract"]

PLUGIN = "ose"

Extractor = Callable[[Path], str]


class OseImportError(Exception):
    """Raised when the PDF cannot be read, is not a supported booklet, or the output folder is not allowed."""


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
    except (LayoutError, UnrecognisedBookError) as exc:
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
            (report.found if section(text, rule["heading"]) is not None else report.missing).append(key)
    return report


def _check_outside_git(folder: Path) -> None:
    resolved = folder.resolve()
    for parent in (resolved, *resolved.parents):
        if (parent / ".git").exists():
            raise OseImportError(f"refusing to write inside a git work tree: {parent}")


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
    parser.add_argument("pdf", type=Path, nargs="+", help="path to a booklet PDF")
    parser.add_argument(
        "--out", type=Path,
        help="rules library folder (default: $XDG_DATA_HOME/solo-rpg-toolkit/rules); the text goes to <out>/ose/",
    )
    args = parser.parse_args(argv)
    env = os.environ if env is None else env
    home = Path.home() if home is None else home
    library = args.out or default_rules_dir(env, home)
    try:
        _check_outside_git(library)
    except OseImportError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    failed = False
    for pdf in args.pdf:
        try:
            if not pdf.is_file():
                raise OseImportError(f"PDF not found: {pdf}")
            report = import_book(pdf, library, extract, SPECS)
        except OseImportError as exc:
            print(f"error: {exc}", file=sys.stderr)
            failed = True
            continue
        total = len(report.found) + len(report.missing)
        print(f"{report.spec.file}: Found {len(report.found)} of {total} rule index sections, written to {report.path}")
        if report.missing:
            print(f"missing: {', '.join(report.missing)}", file=sys.stderr)
        if report.unmatched:
            print(f"{report.spec.file}: overrides that matched no table: {'; '.join(report.unmatched)}", file=sys.stderr)
    return 2 if failed else 0
