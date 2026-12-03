"""What each supported OSE booklet looks like, and the check that a PDF is one of them.

A `BookSpec` holds the facts that differ between booklets: page count, marker text, the file it
writes, the pages to skip and the fonts that mean headings. Recognition reads only the page count
and the text of the first pages, never the file name.
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from .layout import Page

__all__ = ["ADVENTURES", "BookSpec", "SPECS", "UnrecognisedBookError", "recognise"]

FRONT_PAGES = 4


class UnrecognisedBookError(Exception):
    """Raised when a PDF is not one of the supported booklets."""


@dataclass(frozen=True)
class BookSpec:
    name: str
    file: str
    page_count: int
    markers: tuple[str, ...]
    skip_pages: frozenset[int]
    heading_fonts: Mapping[tuple[str, int], int]
    ignore_fonts: frozenset[tuple[str, int]] = frozenset()
    column_split: float = 0.5
    page_number_zone: float = 0.95
    page_offset: int = 2


ADVENTURES = BookSpec(
    name="Old-School Essentials Classic Fantasy: Adventures",
    file="adventures.md",
    page_count=57,
    markers=("table of contents", "adventures", "classic game set"),
    skip_pages=frozenset({1, 2, 3, 4, 5, 48, 49, 50, 51, 52, 53}),
    heading_fonts={("CouncilOT", 51): 1, ("FuturaCon-Bol", 21): 2, ("FuturaCon-Bol", 18): 3},
    ignore_fonts=frozenset({("CouncilOT", 90)}),
)

SPECS: tuple[BookSpec, ...] = (ADVENTURES,)


def recognise(pages: Sequence[Page], specs: Sequence[BookSpec] = SPECS) -> BookSpec:
    front = " ".join(page.text for page in pages[:FRONT_PAGES]).casefold()
    reasons = []
    for spec in specs:
        if len(pages) != spec.page_count:
            reasons.append(f"{spec.name}: {len(pages)} pages, expected {spec.page_count}")
            continue
        missing = [m for m in spec.markers if m not in front]
        if missing:
            reasons.append(f"{spec.name}: the first pages lack {', '.join(repr(m) for m in missing)}")
            continue
        return spec
    raise UnrecognisedBookError("not a supported OSE booklet (" + "; ".join(reasons) + ")")
