"""Finds the tables on a page of positioned fragments and writes them as markdown pipe tables.

The booklets have no table markup. A table starts at a row of two or more fragments in the table
header font, and its body rows are the fragments below it at a steady pitch. pdftohtml merges
neighbouring cells into one fragment when they sit close, so a fragment can hold several cells.
"""
from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field, replace

from .layout import Frag, Segment

__all__ = ["LINE_TOLERANCE", "Table", "find_tables", "squash"]

LINE_TOLERANCE = 4
FIRST_ROW_GAP = 30
PITCH_SLACK = 2
UPPER_GAP = 26
TITLE_RANGE = 50
SIDE_PAD = 20
CENTER_SLACK = 6
COLUMN_GAP = 8

_CODE = re.compile(r"^[^a-z]+$")


@dataclass
class Table:
    top: int
    left: int
    right: int
    header: list[str]
    rows: list[list[str]]
    caption: list[str] = field(default_factory=list)
    heading: str = ""

    def markdown(self) -> str:
        lines = [_row(self.header), _row(["---"] * len(self.header))]
        lines += [_row(row) for row in self.rows]
        table = "\n".join(lines)
        return f"{'; '.join(self.caption)}\n\n{table}" if self.caption else table


def _row(cells: Sequence[str]) -> str:
    return "| " + " | ".join(c.replace("|", "\\|") for c in cells) + " |"


@dataclass
class _Column:
    label: str
    left: float
    right: float
    estimated: bool = False

    @property
    def center(self) -> float:
        return (self.left + self.right) / 2


def find_tables(
    frags: Sequence[Frag], header_fonts: frozenset[tuple[str, int]], stop_fonts: frozenset[tuple[str, int]], middle: float,
) -> tuple[list[Table], list[Frag]]:
    """The tables among `frags`, and the fragments that are not part of any table."""
    used: set[int] = set()
    tables: list[Table] = []
    groups = _by_top(f for f in frags if f.font in header_fonts)
    for group in groups:
        titles = [g for g in groups if 0 < group[0].top - g[0].top <= TITLE_RANGE]
        for header in _split(group, middle, _title_split(titles, middle)):
            if len(header) < 2 or any(id(f) in used for f in header):
                continue
            table = _build(header, frags, header_fonts, stop_fonts, used)
            if table is not None:
                tables.append(table)
    return tables, [f for f in frags if id(f) not in used]


def _by_top(frags: Iterable[Frag]) -> list[list[Frag]]:
    groups: list[list[Frag]] = []
    for frag in sorted(frags, key=lambda f: (f.top, f.left)):
        if groups and frag.top - groups[-1][0].top <= LINE_TOLERANCE:
            groups[-1].append(frag)
        else:
            groups.append([frag])
    for group in groups:
        group.sort(key=lambda f: f.left)
    return groups


def _title_split(titles: list[list[Frag]], middle: float) -> float | None:
    for row in titles:
        if any(f.right <= middle for f in row) and any(f.left >= middle for f in row):
            return min(f.left for f in row if f.left >= middle)
    return None


def _split(group: list[Frag], middle: float, title_split: float | None) -> list[list[Frag]]:
    if not any(f.left < middle < f.right for f in group):
        left = [f for f in group if f.right <= middle]
        right = [f for f in group if f.left >= middle]
        if not left or not right:
            return [group]
        gaps = [b.left - a.right for a, b in zip(group, group[1:], strict=False)]
        across = gaps.pop(len(left) - 1)
        if all(gap < across for gap in gaps):
            return [left, right]
        return [group]
    if title_split is not None:
        left = [f for f in group if f.left < title_split]
        right = [f for f in group if f.left >= title_split]
        if len(left) >= 2 and len(right) >= 2:
            return [left, right]
    return [group]


def _build(
    header: list[Frag], frags: Sequence[Frag], header_fonts: frozenset, stop_fonts: frozenset, used: set[int],
) -> Table | None:
    columns = [col for frag in header for col in _header_columns(frag)]
    top = header[0].top
    left, right = header[0].left, max(f.right for f in header)
    below = [
        f for f in frags
        if f.top > top + LINE_TOLERANCE and id(f) not in used
        and f.left <= right + SIDE_PAD and f.right >= left - SIDE_PAD
    ]
    rows: list[list[Frag]] = []
    previous, pitch = top, None
    for line in _by_top(below):
        gap = line[0].top - previous
        if gap > (FIRST_ROW_GAP if pitch is None else pitch + PITCH_SLACK):
            break
        if any(f.font in header_fonts or f.font in stop_fonts for f in line):
            break
        if line[0].text.lstrip().startswith(("*", "†")):
            break
        if rows and pitch is None:
            pitch = gap
        rows.append(line)
        previous = line[0].top
    if not rows:
        return None
    upper = [
        f for f in frags
        if f.font in header_fonts and id(f) not in used and 0 < top - f.top <= UPPER_GAP
        and f.left > left + LINE_TOLERANCE and f.right > left and f.left < right
    ]
    members = (*header, *upper, *(f for row in rows for f in row))
    used.update(id(frag) for frag in members)
    rows = [_chunks(row) for row in rows]
    columns = _refine(columns, header, rows)
    caption = _join_upper(upper, columns)
    body: list[list[str]] = []
    for line in rows:
        cells = _cells(line, columns)
        filled = sum(1 for c in cells if c)
        if body and filled and (not cells[0] or (len(cells) >= 3 and filled * 2 < len(cells))):
            body[-1] = [f"{a} {b}".strip() for a, b in zip(body[-1], cells, strict=True)]
        else:
            body.append(cells)
    return Table(
        min(f.top for f in (*header, *upper)), min(f.left for f in members), max(f.right for f in members),
        [c.label for c in columns], body, caption,
    )


def _chunks(line: list[Frag]) -> list[Frag]:
    """The fragments of one row, with neighbours closer than a column gap joined into one cell."""
    chunks: list[Frag] = []
    for frag in line:
        last = chunks[-1] if chunks else None
        if last is not None and frag.left - last.right < COLUMN_GAP:
            gap = " " if frag.left - last.right > 1 else ""
            chunks[-1] = replace(
                last, width=max(last.right, frag.right) - last.left,
                segments=(*last.segments, Segment(gap), *frag.segments),
            )
        else:
            chunks.append(frag)
    return chunks


def _header_columns(frag: Frag) -> list[_Column]:
    text = squash(frag.text)
    tokens = text.split(" ")
    if len(tokens) > 1 and all(_CODE.match(t) for t in tokens):
        return [_Column(t, a, b, True) for t, (a, b) in zip(tokens, _even_spans(frag, tokens), strict=True)]
    return [_Column(text, frag.left, frag.right)]


def _refine(columns: list[_Column], header: list[Frag], rows: list[list[Frag]]) -> list[_Column]:
    """Splits a header column wherever one row has separate cells under it.

    A column whose position is estimated from a merged header fragment is never split.
    """
    edges = _edges(columns)
    refined: list[_Column] = []
    for i, column in enumerate(columns):
        under = max(
            ([f for f in row if edges[i] <= (f.left + f.right) / 2 < edges[i + 1]] for row in rows), key=len,
        )
        if len(under) < 2 or column.estimated:
            refined.append(column)
            continue
        source = next(f for f in header if f.left <= column.center <= f.right)
        tokens = squash(source.text).split(" ")
        parts = [_Column("", f.left, f.right) for f in under]
        for part, label in zip(parts, _groups(source, tokens, parts), strict=True):
            part.label = label
        refined.extend(parts)
    return refined


def _edges(columns: list[_Column]) -> list[float]:
    inner = [(a.right + b.left) / 2 for a, b in zip(columns, columns[1:], strict=False)]
    return [float("-inf"), *inner, float("inf")]


def _join_upper(upper: list[Frag], columns: list[_Column]) -> list[str]:
    edges = _edges(columns)
    caption = []
    for frag in sorted(upper, key=lambda f: f.left):
        inside = [c for i, c in enumerate(columns) if frag.left < edges[i + 1] and frag.right > edges[i]]
        text = squash(frag.text)
        if len(inside) == 1:
            inside[0].label = f"{text} {inside[0].label}"
        else:
            caption.append(text)
    return caption


def _cells(line: list[Frag], columns: list[_Column]) -> list[str]:
    pieces = [_tokens(f) for f in line]
    counts = [
        max(1, min(len(tokens), sum(1 for c in columns if f.left - CENTER_SLACK <= c.center <= f.right + CENTER_SLACK)))
        for f, tokens in zip(line, pieces, strict=True)
    ]
    for i, tokens in enumerate(pieces):
        if sum(counts) >= len(columns):
            break
        counts[i] = len(tokens)
    cells = [""] * len(columns)
    if sum(counts) == len(columns):
        index = 0
        for frag, tokens, count in zip(line, pieces, counts, strict=True):
            for group in _groups(frag, tokens, columns[index:index + count]):
                cells[index] = group
                index += 1
        return cells
    for frag, tokens, count in zip(line, pieces, counts, strict=True):
        if count == 1:
            targets = [(squash(frag.text), (frag.left + frag.right) / 2)]
        else:
            targets = [(t, (a + b) / 2) for t, (a, b) in zip(tokens, _token_spans(frag, tokens), strict=True)]
        for text, center in targets:
            index = min(range(len(columns)), key=lambda i: abs(columns[i].center - center))
            cells[index] = f"{cells[index]} {text}".strip()
    return cells


def _tokens(frag: Frag) -> list[str]:
    tokens: list[str] = []
    for word in squash(frag.text).split(" "):
        if tokens and word.startswith("["):
            tokens[-1] = f"{tokens[-1]} {word}"
        else:
            tokens.append(word)
    return tokens


def _groups(frag: Frag, tokens: list[str], columns: list[_Column]) -> list[str]:
    """Splits the words of `frag` among `columns` at the spaces nearest the gaps between the columns."""
    if len(columns) == 1:
        return [" ".join(tokens)]
    if len(tokens) == len(columns):
        return tokens
    spans = _token_spans(frag, tokens)
    spaces = [(a[1] + b[0]) / 2 for a, b in zip(spans, spans[1:], strict=False)]
    breaks: list[int] = []
    for j, edge in enumerate(_edges(columns)[1:-1]):
        first = breaks[-1] + 1 if breaks else 0
        last = len(spaces) - (len(columns) - 2 - j)
        if first >= last:
            break
        breaks.append(min(range(first, last), key=lambda k: abs(spaces[k] - edge)))
    bounds = [0, *(b + 1 for b in breaks), len(tokens)]
    groups = [" ".join(tokens[a:b]) for a, b in zip(bounds, bounds[1:], strict=False)]
    return groups + [""] * (len(columns) - len(groups))


def _even_spans(frag: Frag, tokens: list[str]) -> list[tuple[float, float]]:
    """Token spans spaced at one pitch from the first token's centre to the last's, as table columns are."""
    spans = _token_spans(frag, tokens)
    first, last = (sum(spans[0]) / 2, sum(spans[-1]) / 2)
    pitch = (last - first) / (len(tokens) - 1)
    return [(first + i * pitch - pitch / 2, first + i * pitch + pitch / 2) for i in range(len(tokens))]


def _token_spans(frag: Frag, tokens: list[str]) -> list[tuple[float, float]]:
    total = sum(len(t) for t in tokens) + len(tokens) - 1
    spans, offset = [], 0
    for token in tokens:
        spans.append((frag.left + frag.width * offset / total, frag.left + frag.width * (offset + len(token)) / total))
        offset += len(token) + 1
    return spans


def squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()
