"""Tests for `flextale_books.FlextaleImporter`, the FlexTale QuickStart row of the Books screen, on synthetic text.

The extractor is injected and each fake PDF is an empty file whose name picks the text it yields.
"""
from pathlib import Path

from solo_roll.flextale_books import FlextaleImporter
from solo_roll.flextale_import import FlextaleImportError

TABLE = """\
FlexTable {n}: QuickStart Test Hall

      A          B         C        D                         Outcome
    1-10       1-5       1-12     1-2                    Alpha
    11-20      6-20     13-20    3-20                    Beta
"""
QUICKSTART = "\n".join(TABLE.format(n=n) for n in range(1, 4))
TEXTS = {"quick": QUICKSTART, "other": "FlexTable 1: Dungeon Rooms\n 1-20 Something", "broken": None}


def extract(pdf: Path, mode: str, first: int, last: int) -> str:
    text = TEXTS[pdf.stem]
    if text is None:
        raise FlextaleImportError("pdftotext failed")
    return text if mode == "layout" else ""


def pdfs(tmp_path: Path, *names: str) -> list[Path]:
    for name in names:
        (tmp_path / name).write_bytes(b"")
    return [tmp_path / n for n in names]


def test_detect_finds_the_quickstart_by_its_content_not_its_name(tmp_path):
    steps = []
    files = pdfs(tmp_path, "other.pdf", "quick.pdf", "broken.pdf")

    detection = FlextaleImporter(tmp_path / "out", extract).detect(files, lambda d, t: steps.append((d, t)))

    assert [(f.book, f.pdf.name) for f in detection.found] == [("FlexTale QuickStart", "quick.pdf")]
    assert [p.name for p in detection.unrecognised] == ["other.pdf", "broken.pdf"]
    assert steps == [(1, 3), (2, 3), (3, 3)]


def test_run_writes_the_tables_and_status_reads_them_back(tmp_path):
    out = tmp_path / "out"
    importer = FlextaleImporter(out, extract)
    assert importer.status().have == 0

    found = importer.detect(pdfs(tmp_path, "quick.pdf"), lambda d, t: None).found
    report = importer.run(found, lambda d, t: None)

    assert report.ok
    assert "written to" in report.lines[0] and str(out) in report.lines[0]
    status = importer.status()
    assert (status.have, status.total) == (1, 1) and status.date


def test_run_refuses_an_output_folder_inside_a_git_work_tree(tmp_path):
    (tmp_path / ".git").mkdir()
    importer = FlextaleImporter(tmp_path / "out", extract)

    report = importer.run([importer.detect(pdfs(tmp_path, "quick.pdf"), lambda d, t: None).found[0]], lambda d, t: None)

    assert not report.ok and "git work tree" in report.lines[0]
