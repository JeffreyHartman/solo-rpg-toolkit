"""Tests for `solo_roll.ose_import`, run on synthetic pdftohtml XML from `ose_fakes`.

The extractor is injected, so no PDF or `pdftohtml` is involved.
"""
import re
from pathlib import Path

import pytest

from solo_roll.ose_import import OseImportError, import_book, main
from solo_roll.ose_import.layout import LayoutError, parse_pdftohtml
from solo_roll.ose_import.markdown import convert
from solo_roll.ose_import.spec import SPECS, UnrecognisedBookError, recognise

from ose_fakes import BANNER, BODY, FOLIO, H1, H2, H3, SPEC, booklet, document, page, text

PDF = Path("unused.pdf")


def md(*items: str) -> str:
    return re.sub(r"<!-- page \d+ -->\n\n", "", convert(parse_pdftohtml(booklet(*items)), SPEC))


def test_heading_fonts_map_to_levels():
    out = md(
        text(30, 36, "<b>Chapter</b>", H1), text(100, 36, "<b>Section</b>", H2),
        text(140, 36, "<b>Part</b>", H3), text(180, 36, "Body line."),
    )
    assert out == "# Chapter\n\n## Section\n\n### Part\n\nBody line.\n"


def test_banner_font_and_page_number_are_dropped():
    out = md(
        text(17, 160, "<b>Banner</b>", BANNER), text(17, 160, "<b>Banner</b>", BANNER),
        text(30, 36, "Body."), text(863, 602, "<b>7</b>", FOLIO),
    )
    assert out == "Body.\n"


def test_digit_line_above_the_page_foot_is_kept():
    assert md(text(300, 36, "12")) == "12\n"


def test_multi_line_heading_is_one_heading():
    out = md(text(27, 36, "<b>Time, Weight, and </b>", H1, height=51), text(71, 36, "<b>Movement</b>", H1, height=51))
    assert out == "# Time, Weight, and Movement\n"


def test_bold_label_starts_a_paragraph_and_stays_bold():
    out = md(
        text(100, 36, "First paragraph text", width=200), text(117, 36, "continues here."),
        text(139, 36, "<b>Size:</b>", width=40), text(139, 78, " Label body."),
    )
    assert out == "First paragraph text continues here.\n\n**Size:** Label body.\n"


def test_wider_gap_starts_a_new_paragraph():
    out = md(text(100, 36, "One."), text(117, 36, "Same."), text(150, 36, "Two."))
    assert out == "One. Same.\n\nTwo.\n"


def test_split_word_is_joined():
    out = md(text(100, 36, "the Distanc-"), text(117, 36, "es are short."))
    assert out == "the Distances are short.\n"


def test_hyphen_before_a_capital_or_a_hyphenated_word_stays():
    out = md(text(100, 36, "Old-"), text(117, 36, "School and step-"), text(134, 36, "by-step."))
    assert out == "Old-School and step-by-step.\n"


def test_columns_read_left_then_right_whatever_the_xml_order():
    out = md(
        text(100, 340, "Right top."), text(100, 36, "Left top."),
        text(300, 36, "Left low."), text(300, 340, "Right low."),
    )
    assert out == "Left top.\n\nLeft low.\n\nRight top.\n\nRight low.\n"


def test_a_split_word_joins_across_columns():
    out = md(text(700, 36, "ends mid-"), text(100, 340, "word here."))
    assert out == "ends midword here.\n"


def test_italic_and_bold_italic_markup():
    out = md(text(100, 36, "see <i><b>Help</b></i> and <i>text</i> now"))
    assert out == "see ***Help*** and *text* now\n"


def test_adjacent_styled_fragments_merge():
    out = md(text(100, 36, "<i><b>Hired</b></i>", width=40), text(100, 80, "<i><b>Help</b></i>", width=40))
    assert out == "***Hired Help***\n"


def test_bullet_glyph_becomes_a_list_item():
    out = md(text(100, 36, "▶", width=9), text(100, 54, "<b>Movement:</b>", width=70), text(100, 130, " Rules."))
    assert out == "- **Movement:** Rules.\n"


def test_skipped_pages_are_left_out():
    xml = document(
        page(1, text(30, 36, "Cover")), page(2, text(30, 36, "Credits")),
        page(3, text(30, 36, "Kept.")),
    )
    assert convert(parse_pdftohtml(xml), SPEC) == "<!-- page 1 -->\n\nKept.\n"


def test_output_resolves_rule_headings():
    out = md(text(30, 36, "<b>Ability Checks</b>", H1), text(100, 36, "Roll."))
    from solo_roll.harness.rulebook import section
    assert section(out, "Ability Checks") == "# Ability Checks\n\nRoll."


def test_recognise_accepts_the_page_count_and_markers():
    assert recognise(parse_pdftohtml(booklet()), (SPEC,)) is SPEC


def test_recognise_refuses_a_wrong_page_count_with_the_reason():
    with pytest.raises(UnrecognisedBookError, match="7 pages, expected 6"):
        recognise(parse_pdftohtml(booklet(count=7)), (SPEC,))


def test_recognise_refuses_missing_markers_with_the_reason():
    xml = document(*(page(n, text(10, 10, "Other")) for n in range(1, 7)))
    with pytest.raises(UnrecognisedBookError, match="fake contents"):
        recognise(parse_pdftohtml(xml), (SPEC,))


def test_shipped_specs_are_distinct_files():
    assert len({s.file for s in SPECS}) == len(SPECS)


def test_non_xml_is_a_layout_error():
    with pytest.raises(LayoutError):
        parse_pdftohtml("not xml")


def test_import_book_writes_the_file_and_reports_the_index(tmp_path, monkeypatch):
    monkeypatch.setattr("solo_roll.ose_import.cli.RULES", {
        "ose.a": {"file": "fake.md", "heading": "Alpha"},
        "ose.b": {"file": "fake.md", "heading": "Beta"},
        "ose.c": {"file": "other.md", "heading": "Gamma"},
    })
    xml = booklet(text(30, 36, "<b>Alpha</b>", H1), text(100, 36, "Body."))
    report = import_book(PDF, tmp_path, lambda pdf: xml, (SPEC,))
    assert (tmp_path / "ose" / "fake.md").read_text() == "<!-- page 1 -->\n\n# Alpha\n\nBody.\n"
    assert (report.found, report.missing) == (["ose.a"], ["ose.b"])


def test_import_book_wraps_a_refusal(tmp_path):
    with pytest.raises(OseImportError, match="unused.pdf: not a supported OSE booklet"):
        import_book(PDF, tmp_path, lambda pdf: booklet(count=7), (SPEC,))


def test_main_refuses_other_pdfs_with_exit_2(tmp_path, capsys):
    pdf = tmp_path / "x.pdf"
    pdf.write_bytes(b"")
    code = main([str(pdf), "--out", str(tmp_path / "lib")], extract=lambda p: booklet(count=7))
    assert code == 2
    assert "not a supported OSE booklet" in capsys.readouterr().err
    assert not (tmp_path / "lib" / "ose").exists()


def test_main_reports_found_and_missing(tmp_path, capsys, monkeypatch):
    monkeypatch.setattr("solo_roll.ose_import.cli.SPECS", (SPEC,))
    monkeypatch.setattr("solo_roll.ose_import.cli.RULES", {
        "ose.a": {"file": "fake.md", "heading": "Alpha"},
        "ose.b": {"file": "fake.md", "heading": "Beta"},
    })
    pdf = tmp_path / "x.pdf"
    pdf.write_bytes(b"")
    xml = booklet(text(30, 36, "<b>Alpha</b>", H1))
    code = main([str(pdf), "--out", str(tmp_path / "lib")], extract=lambda p: xml)
    captured = capsys.readouterr()
    assert code == 0
    assert "Found 1 of 2 rule index sections" in captured.out
    assert "missing: ose.b" in captured.err


def test_main_reports_a_missing_pdf(tmp_path, capsys):
    assert main([str(tmp_path / "none.pdf"), "--out", str(tmp_path / "lib")], extract=lambda p: "") == 2
    assert "PDF not found" in capsys.readouterr().err


def test_main_refuses_a_git_work_tree(tmp_path, capsys):
    (tmp_path / ".git").mkdir()
    assert main([str(tmp_path / "x.pdf"), "--out", str(tmp_path / "lib")], extract=lambda p: "") == 2
    assert "git work tree" in capsys.readouterr().err


def test_convert_marks_each_book_page_before_its_first_block():
    xml = document(
        page(1), page(2), page(3, text(30, 36, "<b>Alpha</b>", H1)),
        page(4, text(30, 36, "<b>Beta</b>", H1)),
    )
    assert convert(parse_pdftohtml(xml), SPEC) == "<!-- page 1 -->\n\n# Alpha\n\n<!-- page 2 -->\n\n# Beta\n"


def test_a_repeated_heading_resolves_by_the_rule_page_after_import(tmp_path):
    xml = document(
        page(1, text(10, 40, "Fake Title")), page(2, text(10, 40, "Fake Contents")),
        page(3, text(30, 36, "<b>Wander</b>", H1), text(100, 36, "Early.")),
        page(4, text(30, 36, "<b>Wander</b>", H1), text(100, 36, "Cited.")),
        page(5), page(6),
    )
    import_book(PDF, tmp_path, lambda pdf: xml, (SPEC,))
    from solo_roll.harness.rulebook import section
    assert section((tmp_path / "ose" / "fake.md").read_text(), "Wander", "2") == "# Wander\n\nCited."
