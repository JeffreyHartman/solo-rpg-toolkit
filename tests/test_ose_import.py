"""Tests for `solo_roll.ose_import`, run on synthetic pdftohtml XML from `ose_fakes`.

The extractor is injected, so no PDF or `pdftohtml` is involved.
"""
import json
import re
from pathlib import Path

import pytest

from solo_roll.ose_import import OseImportError, import_book, main
from solo_roll.ose_import.cli import RefusedPdfError, UnrecognisedPdfError
from solo_roll.ose_import.layout import LayoutError, parse_pdftohtml
from solo_roll.ose_import.markdown import convert
from solo_roll.ose_import.spec import SPECS, RefusedBookError, UnrecognisedBookError, recognise

from ose_fakes import BANNER, BODY, FOLIO, H1, H2, H3, SPEC, booklet, booklet_of, document, page, text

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
    with pytest.raises(RefusedBookError, match="7 pages, expected 6: another printing"):
        recognise(parse_pdftohtml(booklet(count=7)), (SPEC,))


def test_recognise_refuses_missing_markers_with_the_reason():
    xml = document(page(1, text(10, 10, "Fake Title")), *(page(n, text(10, 10, "Other")) for n in range(2, 7)))
    with pytest.raises(UnrecognisedBookError, match="fake contents") as caught:
        recognise(parse_pdftohtml(xml), (SPEC,))
    assert not isinstance(caught.value, RefusedBookError)


def test_recognise_does_not_recognise_a_foreign_cover():
    xml = document(*(page(n, text(10, 10, "Other")) for n in range(1, 7)))
    with pytest.raises(UnrecognisedBookError, match="not a supported OSE booklet") as caught:
        recognise(parse_pdftohtml(xml), (SPEC,))
    assert not isinstance(caught.value, RefusedBookError)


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
    with pytest.raises(RefusedPdfError, match="unused.pdf: .*7 pages, expected 6"):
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


def test_header_font_row_with_aligned_cells_becomes_a_pipe_table():
    out = md(
        text(30, 36, "<b>Fake Table</b>", H3, width=120),
        text(60, 70, "<b>Roll</b>", H3, width=30), text(60, 200, "<b>Result</b>", H3, width=50),
        text(83, 80, "1", width=7), text(83, 200, "Alpha", width=40),
        text(103, 80, "2", width=7), text(103, 200, "Beta", width=40),
        text(140, 36, "After."),
    )
    assert out == (
        "### Fake Table\n\n"
        "| Roll | Result |\n| --- | --- |\n| 1 | Alpha |\n| 2 | Beta |\n\n"
        "After.\n"
    )


def test_merged_fragments_split_into_their_columns():
    out = md(
        text(60, 70, "<b>Lvl</b>", H3, width=30), text(60, 248, "<b>AB C D</b>", H3, width=102),
        text(60, 380, "<b>1 2</b>", H3, width=60),
        text(83, 80, "1", width=7), text(83, 250, "19 [0] 11 12 7 8", width=190),
        text(103, 80, "2", width=7), text(103, 246, "17 [+2] 9", width=70), text(103, 341, "10", width=14),
        text(103, 380, "– 1", width=60),
    )
    assert out == (
        "| Lvl | AB | C | D | 1 | 2 |\n| --- | --- | --- | --- | --- | --- |\n"
        "| 1 | 19 [0] | 11 | 12 | 7 | 8 |\n| 2 | 17 [+2] | 9 | 10 | – | 1 |\n"
    )


def test_a_page_wide_table_reads_after_both_columns_above_it_and_before_those_below():
    out = md(
        text(30, 36, "Left above."), text(30, 340, "Right above."),
        text(100, 70, "<b>Roll</b>", H3, width=30), text(100, 290, "<b>Result</b>", H3, width=50),
        text(123, 80, "1", width=7), text(123, 290, "Alpha and more alpha", width=260),
        text(200, 36, "Left below."), text(200, 340, "Right below."),
    )
    assert out == (
        "Left above.\n\nRight above.\n\n"
        "| Roll | Result |\n| --- | --- |\n| 1 | Alpha and more alpha |\n\n"
        "Left below.\n\nRight below.\n"
    )


def test_side_by_side_tables_each_stay_in_their_column():
    out = md(
        text(30, 68, "<b>First</b>", H3, width=60), text(30, 348, "<b>Second</b>", H3, width=60),
        text(60, 73, "<b>A</b>", H3, width=9), text(60, 128, "<b>B</b>", H3, width=9),
        text(60, 354, "<b>C</b>", H3, width=9), text(60, 409, "<b>D</b>", H3, width=9),
        text(82, 73, "1", width=7), text(82, 128, "2", width=7),
        text(82, 354, "3", width=7), text(82, 409, "4", width=7),
    )
    assert out == (
        "### First\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n"
        "### Second\n\n| C | D |\n| --- | --- |\n| 3 | 4 |\n"
    )


def test_a_footnote_or_a_wider_gap_ends_the_table():
    out = md(
        text(60, 70, "<b>A</b>", H3, width=9), text(60, 200, "<b>B</b>", H3, width=9),
        text(83, 70, "1", width=7), text(83, 200, "2", width=7),
        text(103, 70, "3", width=7), text(103, 200, "4", width=7),
        text(126, 63, "* A footnote.", width=100), text(126, 200, "x", width=7),
        text(300, 70, "<b>C</b>", H3, width=9), text(300, 200, "<b>D</b>", H3, width=9),
        text(323, 70, "5", width=7), text(323, 200, "6", width=7),
        text(343, 70, "7", width=7), text(343, 200, "8", width=7),
        text(370, 70, "Prose after.", width=100),
    )
    assert "| 3 | 4 |\n\n* A footnote. x\n\n" in out
    assert out.endswith("| 7 | 8 |\n\nProse after.\n")


def test_header_words_above_one_column_join_it_and_a_group_label_becomes_a_caption():
    out = md(
        text(30, 36, "<b>Fake Table</b>", H3, width=120),
        text(56, 200, "<b>Cost </b>", H3, width=30), text(56, 300, "<b>Saves</b>", H3, width=100),
        text(78, 70, "<b>Item</b>", H3, width=30), text(78, 200, "<b>(gp)</b>", H3, width=30),
        text(78, 300, "<b>D W</b>", H3, width=100),
        text(100, 70, "Rope", width=30), text(100, 205, "1", width=7), text(100, 300, "12 13", width=100),
    )
    assert out == (
        "### Fake Table\n\nSaves\n\n"
        "| Item | Cost (gp) | D | W |\n| --- | --- | --- | --- |\n| Rope | 1 | 12 | 13 |\n"
    )


def test_a_row_with_an_empty_first_cell_continues_the_row_above():
    out = md(
        text(60, 70, "<b>Roll</b>", H3, width=30), text(60, 200, "<b>Effect</b>", H3, width=50),
        text(83, 75, "2", width=7), text(83, 200, "Rowing too", width=80),
        text(103, 200, "unpleasant.", width=80),
        text(123, 75, "3", width=7), text(123, 200, "Calm.", width=40),
    )
    assert out == "| Roll | Effect |\n| --- | --- |\n| 2 | Rowing too unpleasant. |\n| 3 | Calm. |\n"


def test_a_group_label_over_tight_columns_is_a_caption():
    out = md(
        text(56, 241, "<b>Spells</b>", H3, width=34),
        text(78, 70, "<b>Lvl</b>", H3, width=30), text(78, 200, "<b>1 2 3 4 5</b>", H3, width=116),
        text(100, 80, "1", width=7), text(100, 200, "1 2 3 4 5", width=116),
    )
    assert out.startswith("Spells\n\n| Lvl | 1 | 2 | 3 | 4 | 5 |\n")


def test_titles_side_by_side_split_tables_whose_header_crosses_the_middle():
    out = md(
        text(238, 68, "<b>First</b>", H3, width=60), text(238, 391, "<b>Second</b>", H3, width=60),
        text(261, 86, "<b>A</b>", H3, width=20), text(261, 282, "<b>Bee</b>", H3, width=45),
        text(261, 410, "<b>C</b>", H3, width=24), text(261, 490, "<b>D</b>", H3, width=70),
        text(284, 92, "1", width=7), text(284, 282, "2", width=40),
        text(284, 418, "3", width=7), text(284, 518, "4", width=15),
    )
    assert out == (
        "### First\n\n| A | Bee |\n| --- | --- |\n| 1 | 2 |\n\n"
        "### Second\n\n| C | D |\n| --- | --- |\n| 3 | 4 |\n"
    )


def test_single_header_font_lines_side_by_side_are_headings_not_a_table():
    out = md(
        text(400, 36, "<b>Left Title</b>", H3, width=120), text(400, 340, "<b>Right Title</b>", H3, width=120),
        text(422, 36, "Left prose.", width=200), text(422, 340, "Right prose.", width=200),
    )
    assert out == "### Left Title\n\nLeft prose.\n\n### Right Title\n\nRight prose.\n"


def test_a_merged_fragment_splits_by_position_when_its_words_outnumber_its_cells():
    out = md(
        text(261, 86, "<b>A</b>", H3, width=20), text(261, 132, "<b>Plain Speech</b>", H3, width=106),
        text(261, 282, "<b>Ink</b>", H3, width=45),
        text(284, 92, "3", width=7), text(284, 132, "Folksy (halted phrase) Unlettered", width=200),
    )
    assert out.endswith("| 3 | Folksy (halted phrase) | Unlettered |\n")


def test_a_merged_fragment_breaks_at_the_space_nearest_the_column_gap():
    out = md(
        text(261, 86, "<b>A</b>", H3, width=20), text(261, 132, "<b>Plain Speech</b>", H3, width=106),
        text(284, 77, "13–15 Folksy + 1 secondhand", width=180),
    )
    assert out.endswith("| 13–15 | Folksy + 1 secondhand |\n")


def test_separate_cells_under_one_header_fragment_split_that_header():
    out = md(
        text(60, 80, "<b>MOD</b>", H3, width=20), text(60, 130, "<b>Responses Top # Resolve</b>", H3, width=170),
        text(83, 84, "3", width=7), text(83, 140, "–1 2 5", width=150),
        text(103, 84, "4", width=7), text(103, 140, "+2", width=16), text(103, 220, "7", width=7),
        text(103, 280, "8", width=7),
    )
    assert out == (
        "| MOD | Responses | Top # | Resolve |\n| --- | --- | --- | --- |\n"
        "| 3 | –1 | 2 | 5 |\n| 4 | +2 | 7 | 8 |\n"
    )


def test_a_header_that_only_touches_the_middle_stays_one_table():
    out = md(
        text(81, 72, "<b>Level</b>", H3, width=30), text(81, 137, "<b>XP</b>", H3, width=16),
        text(81, 204, "<b>HD</b>", H3, width=18), text(81, 275, "<b>THAC0</b>", H3, width=39),
        text(81, 364, "<b>D</b>", H3, width=9), text(81, 412, "<b>W</b>", H3, width=12),
        text(104, 83, "1", width=7), text(104, 142, "0", width=7), text(104, 201, "1d4", width=22),
        text(104, 277, "19 [0]", width=35), text(104, 361, "13", width=14), text(104, 411, "14", width=14),
    )
    assert out == (
        "| Level | XP | HD | THAC0 | D | W |\n| --- | --- | --- | --- | --- | --- |\n"
        "| 1 | 0 | 1d4 | 19 [0] | 13 | 14 |\n"
    )


def test_a_mostly_empty_row_continues_the_row_above():
    out = md(
        text(60, 40, "<b>Vessel</b>", H3, width=40), text(60, 130, "<b>Cost</b>", H3, width=30),
        text(60, 180, "<b>Usage</b>", H3, width=40), text(60, 260, "<b>Beam</b>", H3, width=30),
        text(60, 296, "<b>Dr</b>", H3, width=14),
        text(83, 40, "Wooden barge", width=70), text(83, 130, "40", width=14),
        text(83, 180, "Harbour,", width=50), text(83, 260, "31’", width=20), text(83, 296, "3’", width=14),
        text(103, 40, "(heavy)", width=40), text(103, 180, "calm pond", width=50),
    )
    assert out.endswith("| Wooden barge (heavy) | 40 | Harbour, calm pond | 31’ | 3’ |\n")


def test_columns_from_a_merged_header_are_evenly_spaced():
    out = md(
        text(81, 71, "<b>HD</b>", H3, width=69),
        text(81, 238, "<b>–3 –2 –1 0 1 2 3 4 5 6 7 8 9</b>", H3, width=346),
        text(104, 84, "5", width=41), text(104, 238, "17 16 15 14 13 12 11 10 9", width=233),
        text(104, 492, "8", width=7), text(104, 520, "7", width=7), text(104, 547, "6", width=7),
        text(104, 575, "5", width=7),
    )
    assert out.endswith("| 5 | 17 | 16 | 15 | 14 | 13 | 12 | 11 | 10 | 9 | 8 | 7 | 6 | 5 |\n")


TABLE_XML = booklet(
    text(30, 36, "<b>Alpha</b>", H3, width=120),
    text(60, 70, "<b>Roll</b>", H3, width=30), text(60, 200, "<b>Result</b>", H3, width=50),
    text(83, 80, "1", width=7), text(83, 200, "Wrong", width=40),
    text(103, 80, "2", width=7), text(103, 200, "Beta", width=40),
)


def write_overrides(library: Path, data) -> None:
    (library / "ose").mkdir(parents=True, exist_ok=True)
    (library / "ose" / "overrides.json").write_text(json.dumps(data))


def test_an_override_changes_a_table_on_every_import(tmp_path):
    write_overrides(tmp_path, {"fake.md": [
        {"heading": "Alpha", "ops": [{"op": "cell", "row": 1, "column": 2, "text": "Right"}]},
    ]})
    for _ in range(2):
        report = import_book(PDF, tmp_path, lambda pdf: TABLE_XML, (SPEC,))
        text_out = (tmp_path / "ose" / "fake.md").read_text()
        assert "| 1 | Right |\n| 2 | Beta |" in text_out
        assert report.unmatched == []


def test_override_ops_replace_the_header_a_row_or_the_whole_table(tmp_path):
    write_overrides(tmp_path, {"fake.md": [
        {"heading": "Alpha", "ops": [
            {"op": "header", "cells": ["d2", "Outcome"]},
            {"op": "row", "row": 2, "cells": ["2", "Gamma"]},
        ]},
    ]})
    import_book(PDF, tmp_path, lambda pdf: TABLE_XML, (SPEC,))
    assert "| d2 | Outcome |\n| --- | --- |\n| 1 | Wrong |\n| 2 | Gamma |" in (tmp_path / "ose" / "fake.md").read_text()
    write_overrides(tmp_path, {"fake.md": [
        {"heading": "Alpha", "ops": [{"op": "replace", "header": ["A", "B", "C"], "rows": [["x", "y", "z"]]}]},
    ]})
    import_book(PDF, tmp_path, lambda pdf: TABLE_XML, (SPEC,))
    assert "### Alpha\n\n| A | B | C |\n| --- | --- | --- |\n| x | y | z |\n" in (tmp_path / "ose" / "fake.md").read_text()


def test_overrides_that_match_no_table_are_reported(tmp_path, capsys, monkeypatch):
    write_overrides(tmp_path / "lib", {
        "fake.md": [
            {"heading": "Nowhere", "ops": []},
            {"heading": "Alpha", "table": 2, "ops": []},
        ],
        "other.md": [{"heading": "Elsewhere", "ops": []}],
    })
    report = import_book(PDF, tmp_path / "lib", lambda pdf: TABLE_XML, (SPEC,))
    assert report.unmatched == ["Nowhere", "Alpha (table 2)"]
    monkeypatch.setattr("solo_roll.ose_import.cli.SPECS", (SPEC,))
    pdf = tmp_path / "x.pdf"
    pdf.write_bytes(b"")
    assert main([str(pdf), "--out", str(tmp_path / "lib")], extract=lambda p: TABLE_XML) == 0
    assert "fake.md: overrides that matched no table: Nowhere; Alpha (table 2)" in capsys.readouterr().err


def test_a_bad_overrides_file_is_an_import_error(tmp_path):
    (tmp_path / "ose").mkdir()
    (tmp_path / "ose" / "overrides.json").write_text("{not json")
    with pytest.raises(OseImportError, match="overrides.json"):
        import_book(PDF, tmp_path, lambda pdf: TABLE_XML, (SPEC,))
    write_overrides(tmp_path, {"fake.md": [{"heading": "Alpha", "ops": [{"op": "cell", "row": 9, "column": 1, "text": "x"}]}]})
    with pytest.raises(OseImportError, match="Alpha: no row 9"):
        import_book(PDF, tmp_path, lambda pdf: TABLE_XML, (SPEC,))


def test_the_title_row_not_an_upper_header_row_splits_side_by_side_tables():
    out = md(
        text(638, 68, "<b>First</b>", H3, width=112), text(638, 390, "<b>Second</b>", H3, width=149),
        text(661, 257, "<b>Retainers</b>", H3, width=55), text(661, 406, "<b>Prime </b>", H3, width=37),
        text(678, 83, "<b>A</b>", H3, width=25), text(678, 135, "<b>Bee</b>", H3, width=197),
        text(678, 396, "<b>Requisite</b>", H3, width=53), text(678, 492, "<b>D</b>", H3, width=68),
        text(701, 92, "1", width=7), text(701, 169, "2", width=15),
        text(701, 412, "3", width=22), text(701, 510, "4", width=34),
    )
    assert "### Second\n\n| Prime Requisite | D |\n| --- | --- |\n| 3 | 4 |\n" in out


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


@pytest.mark.parametrize("spec", SPECS, ids=lambda s: s.file)
def test_every_shipped_booklet_is_recognised_from_its_page_count_and_front_text(spec):
    assert recognise(parse_pdftohtml(booklet_of(spec))) is spec


def test_the_shipped_booklets_are_the_nine_that_the_owner_has():
    assert sorted(s.file for s in SPECS) == [
        "advanced-characters.md", "advanced-magic.md", "advanced-monsters.md", "advanced-treasures.md",
        "adventures.md", "characters.md", "magic.md", "monsters.md", "treasures.md",
    ]


def test_advanced_booklets_write_their_own_file_names_beside_the_classic_ones(tmp_path):
    by_file = {s.file: s for s in SPECS}
    for name in ("characters.md", "advanced-characters.md"):
        import_book(PDF, tmp_path, lambda pdf, spec=by_file[name]: booklet_of(spec), SPECS)
    assert sorted(p.name for p in (tmp_path / "ose").iterdir()) == ["advanced-characters.md", "characters.md"]


@pytest.mark.parametrize("spec", SPECS, ids=lambda s: s.file)
def test_a_booklet_with_another_page_count_is_refused_with_the_reason(spec):
    count = spec.page_count + 1
    with pytest.raises(RefusedBookError, match=f"{count} pages, expected {spec.page_count}: another printing"):
        recognise(parse_pdftohtml(booklet_of(spec, count=count)))


@pytest.mark.parametrize("cover", ["Rules Tome", "Player\u2019s Tome A D V A N C E D"])
def test_a_one_volume_tome_is_refused_even_with_a_booklet_marker_in_the_front_text(cover):
    spec = SPECS[0]
    xml = booklet_of(spec, count=257, cover=cover)
    with pytest.raises(RefusedBookError, match="257 pages: its page numbers differ"):
        recognise(parse_pdftohtml(xml))


def test_a_cover_title_alone_does_not_make_a_booklet():
    spec = SPECS[0]
    xml = document(page(1, text(10, 40, "Adventures")), *(page(n, text(10, 10, "Other")) for n in range(2, 58)))
    with pytest.raises(UnrecognisedBookError, match="the first pages lack") as caught:
        recognise(parse_pdftohtml(xml))
    assert not isinstance(caught.value, RefusedBookError)


def folder_of(tmp_path, names):
    for name in names:
        path = tmp_path / "books" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"")
    return tmp_path / "books"


def by_name(spec_files, extra=None):
    docs = {f"{s.file}.pdf": booklet_of(s) for s in SPECS if s.file in spec_files}
    docs.update(extra or {})
    return lambda pdf: docs.get(pdf.name, document(page(1, text(10, 10, "Elsewhere"))))


def test_a_folder_is_searched_with_its_subfolders_and_each_booklet_is_written(tmp_path, capsys, monkeypatch):
    monkeypatch.setattr("solo_roll.ose_import.cli.RULES", {})
    folder = folder_of(tmp_path, ["adventures.md.pdf", "sub/deeper/magic.md.pdf", "sub/notes.txt"])
    code = main([str(folder), "--out", str(tmp_path / "lib")], extract=by_name({"adventures.md", "magic.md"}))
    assert code == 0
    assert sorted(p.name for p in (tmp_path / "lib" / "ose").iterdir()) == ["adventures.md", "magic.md"]


def test_a_folder_lists_the_refused_and_the_unrecognised_pdfs_and_still_succeeds(tmp_path, capsys, monkeypatch):
    monkeypatch.setattr("solo_roll.ose_import.cli.RULES", {})
    folder = folder_of(tmp_path, ["adventures.md.pdf", "tome.pdf", "Dark Sun.pdf", "other/Crawler.PDF"])
    tome = booklet_of(SPECS[0], count=257, cover="Player\u2019s Tome")
    code = main([str(folder), "--out", str(tmp_path / "lib")], extract=by_name({"adventures.md"}, {"tome.pdf": tome}))
    out = capsys.readouterr()
    assert code == 0
    assert "refused: tome.pdf: " in out.out
    assert "not recognised:" in out.out
    assert str(folder / "Dark Sun.pdf") in out.out and str(folder / "other" / "Crawler.PDF") in out.out
    assert "adventures.md.pdf" not in out.out.split("not recognised:")[1]


def test_a_named_pdf_that_is_not_a_booklet_is_an_error(tmp_path, capsys):
    pdf = tmp_path / "x.pdf"
    pdf.write_bytes(b"")
    code = main([str(pdf), "--out", str(tmp_path / "lib")], extract=lambda p: document(page(1, text(10, 10, "Elsewhere"))))
    assert code == 2
    assert "not a supported OSE booklet" in capsys.readouterr().err


def test_a_folder_with_no_pdf_is_an_error(tmp_path, capsys):
    (tmp_path / "empty").mkdir()
    assert main([str(tmp_path / "empty"), "--out", str(tmp_path / "lib")], extract=lambda p: "") == 2
    assert "no PDF found" in capsys.readouterr().err


def test_the_report_counts_the_index_over_all_written_files_and_says_when_all_resolve(tmp_path, capsys, monkeypatch):
    monkeypatch.setattr("solo_roll.ose_import.cli.RULES", {
        "ose.a": {"file": "adventures.md", "heading": "Alpha"},
        "ose.b": {"file": "magic.md", "heading": "Beta"},
    })
    folder = folder_of(tmp_path, ["adventures.md.pdf", "magic.md.pdf"])
    docs = {
        "adventures.md.pdf": booklet_of(SPECS[0], text(30, 36, "<b>Alpha</b>", H1)),
        "magic.md.pdf": booklet_of(SPECS[2], text(30, 36, "<b>Beta</b>", H1)),
    }
    main([str(folder), "--out", str(tmp_path / "lib")], extract=lambda p: docs[p.name])
    assert "All 2 rule index sections resolve, in 2 files." in capsys.readouterr().out


def test_the_report_names_a_section_that_is_missing_or_whose_file_was_not_written(tmp_path, capsys, monkeypatch):
    monkeypatch.setattr("solo_roll.ose_import.cli.RULES", {
        "ose.a": {"file": "adventures.md", "heading": "Alpha"},
        "ose.b": {"file": "magic.md", "heading": "Beta"},
        "ose.c": {"file": "monsters.md", "heading": "Gamma"},
    })
    folder = folder_of(tmp_path, ["adventures.md.pdf", "magic.md.pdf"])
    docs = {
        "adventures.md.pdf": booklet_of(SPECS[0], text(30, 36, "<b>Alpha</b>", H1)),
        "magic.md.pdf": booklet_of(SPECS[2]),
    }
    main([str(folder), "--out", str(tmp_path / "lib")], extract=lambda p: docs[p.name])
    assert "Found 1 of 3 rule index sections in 2 files; missing: ose.b, ose.c" in capsys.readouterr().out


def test_a_word_split_inside_bold_or_italic_text_is_joined():
    out = md(text(100, 36, "see <i><b>eva-</b></i>"), text(117, 36, "<i><b>sion</b></i> now"))
    assert out == "see ***evasion*** now\n"


@pytest.mark.parametrize(("file", "last_intro_page"), [("characters.md", 9), ("advanced-characters.md", 7)])
def test_a_long_introduction_is_skipped(file, last_intro_page):
    spec = next(s for s in SPECS if s.file == file)
    assert set(range(1, last_intro_page + 1)) <= spec.skip_pages
    assert last_intro_page + 1 not in spec.skip_pages


@pytest.mark.parametrize("xml", [
    '<pdf2xml><page number="x" width="1" height="1"></page></pdf2xml>',
    '<pdf2xml><fontspec id="0" size="big" family="F"/></pdf2xml>',
])
def test_a_bad_number_in_the_xml_is_a_layout_error(xml):
    with pytest.raises(LayoutError):
        parse_pdftohtml(xml)


def test_an_override_file_key_that_names_no_booklet_is_reported(tmp_path, capsys, monkeypatch):
    write_overrides(tmp_path / "lib", {"fake.md": [], "charcters.md": [{"heading": "Alpha", "ops": []}]})
    monkeypatch.setattr("solo_roll.ose_import.cli.SPECS", (SPEC,))
    pdf = tmp_path / "x.pdf"
    pdf.write_bytes(b"")
    assert main([str(pdf), "--out", str(tmp_path / "lib")], extract=lambda p: TABLE_XML) == 0
    assert "overrides for charcters.md match no booklet file" in capsys.readouterr().err
