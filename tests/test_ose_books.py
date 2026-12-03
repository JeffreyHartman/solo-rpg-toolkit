"""Tests for `ose_import.importer.OseImporter`, the OSE rows of the Books screen, on synthetic pdftohtml XML.

Each fake PDF is an empty file named after the spec whose XML the injected extractors return for it.
"""
from pathlib import Path

import pytest

from solo_roll.ose_import.cli import OseImportError
from solo_roll.ose_import.importer import OseImporter, pdfinfo_pages
from solo_roll.ose_import.spec import ADVANCED_MAGIC, ADVENTURES, CLASSIC_CHARACTERS, SPECS

from ose_fakes import H1, booklet_of, document, front_pages, page, text

BY_NAME = {s.file: s for s in SPECS}


def fake_extract(pdf: Path) -> str:
    if pdf.stem == "tome":
        return document(*front_pages(ADVENTURES, cover="Rules Tome"), *(page(n) for n in range(3, 300)))
    spec = BY_NAME.get(pdf.stem + ".md")
    return booklet_of(spec, text(30, 36, "<b>Doors</b>", H1)) if spec else document(page(1, text(10, 40, "A module")))


class Calls:
    def __init__(self):
        self.full: list[str] = []
        self.counts: list[str] = []

    def extract(self, pdf: Path) -> str:
        self.full.append(pdf.name)
        return fake_extract(pdf)

    def front(self, pdf: Path, last: int) -> str:
        return document(*_pages(fake_extract(pdf))[:last])

    def count(self, pdf: Path) -> int:
        self.counts.append(pdf.name)
        return fake_extract(pdf).count("<page ")


def _pages(xml: str) -> list[str]:
    body = xml.split("<page ")[1:]
    return ["<page " + p.replace("</pdf2xml>", "") for p in body]


def importer(tmp_path: Path, calls: Calls, specs=(ADVENTURES, CLASSIC_CHARACTERS)) -> OseImporter:
    return OseImporter("OSE Classic Fantasy", specs, tmp_path / "rules",
                       extract=calls.extract, read_front=calls.front, count_pages=calls.count)


def pdfs(tmp_path: Path, *names: str) -> list[Path]:
    folder = tmp_path / "pdfs"
    folder.mkdir(exist_ok=True)
    for name in names:
        (folder / name).write_bytes(b"")
    return [folder / n for n in names]


def test_detect_finds_the_set_s_booklets_and_reads_no_whole_pdf(tmp_path):
    calls = Calls()
    found = pdfs(tmp_path, "adventures.pdf", "advanced-magic.pdf", "module.pdf", "tome.pdf")

    detection = importer(tmp_path, calls).detect(found, lambda d, t: None)

    assert [(f.book, f.pdf.name) for f in detection.found] == [(ADVENTURES.name, "adventures.pdf")]
    assert [p.name for p in detection.unrecognised] == ["advanced-magic.pdf", "module.pdf"]
    assert len(detection.refused) == 1 and detection.refused[0].startswith("tome.pdf: Classic Fantasy Rules Tome")
    assert calls.full == []
    assert "module.pdf" not in calls.counts


def test_run_writes_each_booklet_and_reports_its_rule_index_sections(tmp_path):
    calls = Calls()
    shelf_importer = importer(tmp_path, calls)
    detection = shelf_importer.detect(pdfs(tmp_path, "adventures.pdf"), lambda d, t: None)

    report = shelf_importer.run(detection.found, lambda d, t: None)

    assert (tmp_path / "rules" / "ose" / "adventures.md").is_file()
    assert report.lines[0].startswith(f"{ADVENTURES.name}: found 1 of 9 rule index sections")
    assert report.ok is False


def test_status_counts_the_set_s_files_in_the_rules_library(tmp_path):
    calls = Calls()
    shelf_importer = importer(tmp_path, calls)
    assert shelf_importer.status().have == 0

    (tmp_path / "rules" / "ose").mkdir(parents=True)
    (tmp_path / "rules" / "ose" / "characters.md").write_text("# x")
    (tmp_path / "rules" / "ose" / ADVANCED_MAGIC.file).write_text("# x")

    status = shelf_importer.status()
    assert (status.have, status.total) == (1, 2)
    assert status.date is not None


def test_run_refuses_a_rules_library_inside_a_git_work_tree(tmp_path):
    (tmp_path / ".git").mkdir()
    calls = Calls()
    shelf_importer = importer(tmp_path, calls)
    detection = shelf_importer.detect(pdfs(tmp_path, "adventures.pdf"), lambda d, t: None)

    report = shelf_importer.run(detection.found, lambda d, t: None)

    assert report.ok is False and "git work tree" in report.lines[0]
    assert not (tmp_path / "rules").exists()


def test_run_reports_overrides_that_matched_no_table(tmp_path):
    (tmp_path / "rules" / "ose").mkdir(parents=True)
    (tmp_path / "rules" / "ose" / "overrides.json").write_text(
        '{"adventures.md": [{"heading": "Nowhere", "ops": []}]}'
    )
    calls = Calls()
    shelf_importer = importer(tmp_path, calls)
    detection = shelf_importer.detect(pdfs(tmp_path, "adventures.pdf"), lambda d, t: None)

    report = shelf_importer.run(detection.found, lambda d, t: None)

    assert f"{ADVENTURES.name}: overrides that matched no table: Nowhere" in report.lines
    assert report.ok is False


def test_run_reports_an_overrides_key_that_names_no_booklet(tmp_path):
    (tmp_path / "rules" / "ose").mkdir(parents=True)
    (tmp_path / "rules" / "ose" / "overrides.json").write_text('{"adventures.md": [], "advnetures.md": []}')
    calls = Calls()
    shelf_importer = importer(tmp_path, calls)
    detection = shelf_importer.detect(pdfs(tmp_path, "adventures.pdf"), lambda d, t: None)

    report = shelf_importer.run(detection.found, lambda d, t: None)

    assert "overrides for advnetures.md match no booklet file" in report.lines
    assert report.ok is False


def fake_pdfinfo(tmp_path: Path, monkeypatch, output: str) -> None:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    tool = bin_dir / "pdfinfo"
    tool.write_text(f"#!/bin/sh\nprintf '%s' '{output}'\n")
    tool.chmod(0o755)
    monkeypatch.setenv("PATH", str(bin_dir))


def test_pdfinfo_pages_reads_the_page_count(tmp_path, monkeypatch):
    fake_pdfinfo(tmp_path, monkeypatch, "Title: x\nPages:          36\n")

    assert pdfinfo_pages(tmp_path / "a.pdf") == 36


def test_pdfinfo_pages_with_no_page_count_is_an_import_error(tmp_path, monkeypatch):
    fake_pdfinfo(tmp_path, monkeypatch, "Title: x\nPages:\n")

    with pytest.raises(OseImportError, match="no page count"):
        pdfinfo_pages(tmp_path / "a.pdf")


def test_pdfinfo_pages_without_pdfinfo_says_to_install_poppler(tmp_path, monkeypatch):
    monkeypatch.setenv("PATH", str(tmp_path))

    with pytest.raises(OseImportError, match="install poppler"):
        pdfinfo_pages(tmp_path / "a.pdf")
