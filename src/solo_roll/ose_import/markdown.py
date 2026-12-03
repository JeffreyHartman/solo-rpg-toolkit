"""Turns the pages of one booklet into markdown, following a `BookSpec`.

Per page: drop the ignored fonts and the page number, take out the tables, split the rest into two
columns, group each column into lines, then read left column before right. A table as wide as the
page splits the page into bands, read top to bottom. Heading fonts become `#` levels, and a bold
label that opens a line starts a new paragraph.
"""
from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from .layout import Frag, Page, Segment
from .overrides import apply_overrides
from .spec import BookSpec
from .tables import Table, find_tables

__all__ = ["Line", "convert", "page_lines", "render"]

LINE_TOLERANCE = 4
BULLET = "▶"
_BROKEN = re.compile(r"(?<!-)-(\*{0,3})$")
WIDE_TABLE = 0.6


@dataclass
class Line:
    frags: list[Frag]
    column: int
    page: int
    band: int = 0

    @property
    def top(self) -> int:
        return self.frags[0].top

    @property
    def height(self) -> int:
        return max(f.height for f in self.frags)

    @property
    def plain(self) -> str:
        return _squash("".join(_join(self.frags, plain=True)))

    @property
    def markdown(self) -> str:
        return _squash("".join(_join(self.frags, plain=False)))

    def heading_level(self, spec: BookSpec) -> int | None:
        levels = {spec.heading_fonts.get(f.font) for f in self.frags}
        return levels.pop() if len(levels) == 1 else None

    @property
    def opens_with_label(self) -> bool:
        first = self.frags[0]
        return all(s.bold and not s.italic for s in first.segments if s.text.strip()) and bool(first.text.strip())


def page_lines(page: Page, spec: BookSpec) -> list[Line | Table]:
    """The lines and tables of one page in reading order: by band, then the left column top to bottom, then the right."""
    seen: set[tuple[int, int, str]] = set()
    kept: list[Frag] = []
    for frag in page.frags:
        key = (frag.top, frag.left, frag.text)
        if not frag.text.strip() or frag.font in spec.ignore_fonts or key in seen:
            continue
        seen.add(key)
        if not _is_page_number(frag, page, spec):
            kept.append(frag)
    middle = page.width * spec.column_split
    deepest = max(spec.heading_fonts.values(), default=0)
    header_fonts = frozenset(font for font, level in spec.heading_fonts.items() if level == deepest)
    tables, kept = find_tables(kept, header_fonts, frozenset(spec.heading_fonts) - header_fonts, middle)
    wide = [t for t in tables if t.left < middle < t.right and t.right - t.left > page.width * WIDE_TABLE]
    bands = sorted(t.top for t in wide)
    columns: list[list[Frag]] = [[], []]
    for frag in kept:
        columns[0 if frag.left < middle else 1].append(frag)
    lines: list[Line] = []
    for index, frags in enumerate(columns):
        current: Line | None = None
        for frag in sorted(frags, key=lambda f: (f.top, f.left)):
            if current is not None and frag.top - current.top <= LINE_TOLERANCE:
                current.frags.append(frag)
            else:
                current = Line([frag], index, page.number, _band(frag.top, bands))
                lines.append(current)
    for line in lines:
        line.frags.sort(key=lambda f: f.left)

    def order(item: Line | Table) -> tuple[int, int, int]:
        if isinstance(item, Line):
            return (item.band, item.column, item.top)
        if item in wide:
            return (_band(item.top, bands) + 1, -1, item.top)
        return (_band(item.top, bands), 0 if item.left < middle else 1, item.top)

    return sorted([*lines, *tables], key=order)


def _band(top: int, bands: Sequence[int]) -> int:
    return sum(1 for b in bands if b < top)


def convert(pages: Iterable[Page], spec: BookSpec) -> str:
    return render(pages, spec)[0]


def render(
    pages: Iterable[Page], spec: BookSpec, overrides: Sequence[Mapping[str, Any]] = (),
) -> tuple[str, list[str]]:
    """The markdown of the booklet with `overrides` applied to its tables, and the overrides that matched no table."""
    blocks: list[tuple[str, str]] = []
    tables: list[Table] = []
    marks: dict[int, int] = {}
    previous: Line | None = None
    for page in pages:
        if page.number in spec.skip_pages:
            continue
        marks[len(blocks)] = page.number - spec.page_offset
        for line in page_lines(page, spec):
            if isinstance(line, Table):
                line.heading = next((text.lstrip("#").strip() for kind, text in reversed(blocks) if kind[0] == "h"), "")
                blocks.append(("table", str(len(tables))))
                tables.append(line)
                previous = None
                continue
            level = line.heading_level(spec)
            if level is not None:
                _heading(blocks, previous, line, level)
            else:
                _body(blocks, previous, line)
            previous = line
    unmatched = apply_overrides(tables, overrides)
    parts = []
    for index, (kind, text) in enumerate(blocks):
        if index in marks:
            parts.append(f"<!-- page {marks[index]} -->")
        parts.append(tables[int(text)].markdown() if kind == "table" else _merge_styles(text))
    return "\n\n".join(parts) + "\n", unmatched


def _merge_styles(text: str) -> str:
    return re.sub(r"(?<!\*)(\*{1,3}) \1(?!\*)", " ", text)


def _heading(blocks: list[tuple[str, str]], previous: Line | None, line: Line, level: int) -> None:
    kind = f"h{level}"
    if blocks and blocks[-1][0] == kind and _continues(previous, line) and line.top - previous.top <= line.height:
        blocks[-1] = (kind, f"{blocks[-1][1]} {line.plain}")
    else:
        blocks.append((kind, f"{'#' * level} {line.plain}"))


def _body(blocks: list[tuple[str, str]], previous: Line | None, line: Line) -> None:
    text = line.markdown
    if text.startswith(BULLET):
        text = "- " + text[1:].lstrip()
        blocks.append(("p", text))
        return
    in_paragraph = bool(blocks) and blocks[-1][0] == "p" and previous is not None
    gap = line.top - previous.top if previous is not None else 0
    same_column = previous is not None and previous.column == line.column and previous.page == line.page
    new = (
        not in_paragraph
        or line.opens_with_label
        or (same_column and gap > line.height)
        or (not same_column and not _BROKEN.search(blocks[-1][1]))
    )
    if new:
        blocks.append(("p", text))
    else:
        blocks[-1] = ("p", _glue(blocks[-1][1], text))


def _glue(head: str, tail: str) -> str:
    """Joins a paragraph line to the next. A word split at a line end joins with no space, inside one style too."""
    broken = _BROKEN.search(head)
    marker = broken.group(1) if broken else ""
    if broken is None or re.match(r"\**", tail).group(0) != marker:
        return f"{head} {tail}"
    word = tail[len(marker):]
    first = word.split(" ", 1)[0]
    if first[:1].islower() and "-" not in first:
        return head[:broken.start()] + word
    return head[:broken.start() + 1] + word


def _continues(previous: Line | None, line: Line) -> bool:
    return previous is not None and previous.column == line.column and previous.page == line.page


def _is_page_number(frag: Frag, page: Page, spec: BookSpec) -> bool:
    return frag.text.strip().isdigit() and frag.top > page.height * spec.page_number_zone


def _join(frags: Sequence[Frag], plain: bool) -> Iterable[str]:
    previous: Frag | None = None
    last = ""
    for frag in frags:
        text = "".join(s.text for s in frag.segments) if plain else "".join(_mark(frag.segments))
        if previous is not None and frag.left - previous.right > 1 and not last.endswith(" ") and not text.startswith(" "):
            yield " "
        yield text
        previous, last = frag, text


def _mark(segments: Iterable[Segment]) -> Iterable[str]:
    for seg in segments:
        core = seg.text.strip()
        if not core or not (seg.bold or seg.italic):
            yield seg.text
            continue
        marker = "***" if seg.bold and seg.italic else "**" if seg.bold else "*"
        lead = seg.text[: len(seg.text) - len(seg.text.lstrip())]
        trail = seg.text[len(seg.text.rstrip()):]
        yield f"{lead}{marker}{core}{marker}{trail}"


def _squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()
