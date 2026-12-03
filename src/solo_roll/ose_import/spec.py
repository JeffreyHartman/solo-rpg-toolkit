"""What each supported OSE booklet looks like, and the check that a PDF is one of them.

A `BookSpec` holds the facts that differ between booklets: page count, cover title, marker text, the file it
writes, the pages to skip and the fonts that mean headings. Recognition reads only the page count
and the text of the first pages, never the file name.
"""
from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

from .layout import Page

__all__ = [
    "ADVENTURES", "BookSpec", "FRONT_PAGES", "RefusedBookError", "SPECS", "UnrecognisedBookError", "recognise",
    "recognise_front",
]

FRONT_PAGES = 4


class UnrecognisedBookError(Exception):
    """Raised when a PDF is not one of the supported booklets."""


class RefusedBookError(UnrecognisedBookError):
    """Raised when a PDF is an OSE book that the importer will not convert: a one-volume tome, or another printing of a booklet."""


@dataclass(frozen=True)
class BookSpec:
    name: str
    file: str
    page_count: int
    title: str
    markers: tuple[str, ...]
    skip_pages: frozenset[int]
    heading_fonts: Mapping[tuple[str, int], int]
    ignore_fonts: frozenset[tuple[str, int]] = frozenset()
    column_split: float = 0.5
    page_number_zone: float = 0.95
    page_offset: int = 2


_HEADINGS = {("CouncilOT", 51): 1, ("FuturaCon-Bol", 21): 2, ("FuturaCon-Bol", 18): 3}
_BANNER = frozenset({("CouncilOT", 90)})
_CLASSIC = "classic game set"
_ADVANCED = "advanced expansion set"
_FRONT_MATTER = frozenset(range(1, 6))
"""The cover, a blank page, the credits, the contents and a one-page Introduction. The Introduction is Product Identity."""


def _booklet(
    set_name: str, title: str, file: str, page_count: int, marker: str, back_matter: range,
    front_matter: frozenset[int] = _FRONT_MATTER,
) -> BookSpec:
    return BookSpec(
        name=f"Old-School Essentials {set_name}: {title}",
        file=file,
        page_count=page_count,
        title=title.casefold(),
        markers=("table of contents", marker),
        skip_pages=front_matter | frozenset(back_matter),
        heading_fonts=_HEADINGS,
        ignore_fonts=_BANNER,
    )


ADVENTURES = _booklet("Classic Fantasy", "Adventures", "adventures.md", 57, _CLASSIC, range(48, 54))
CLASSIC_CHARACTERS = _booklet(
    "Classic Fantasy", "Characters", "characters.md", 73, _CLASSIC, range(64, 70), frozenset(range(1, 10)))
CLASSIC_MAGIC = _booklet("Classic Fantasy", "Magic", "magic.md", 57, _CLASSIC, range(48, 54))
CLASSIC_MONSTERS = _booklet("Classic Fantasy", "Monsters", "monsters.md", 97, _CLASSIC, range(88, 94))
CLASSIC_TREASURES = _booklet("Classic Fantasy", "Treasures", "treasures.md", 65, _CLASSIC, range(56, 62))
ADVANCED_CHARACTERS = _booklet(
    "Advanced Fantasy", "Characters", "advanced-characters.md", 65, _ADVANCED, range(56, 62), frozenset(range(1, 8)))
ADVANCED_MAGIC = _booklet("Advanced Fantasy", "Magic", "advanced-magic.md", 57, _ADVANCED, range(48, 54))
ADVANCED_MONSTERS = _booklet(
    "Advanced Fantasy", "Monsters", "advanced-monsters.md", 65, _ADVANCED, range(56, 62))
ADVANCED_TREASURES = _booklet(
    "Advanced Fantasy", "Treasures", "advanced-treasures.md", 65, _ADVANCED, range(54, 62))

SPECS: tuple[BookSpec, ...] = (
    ADVENTURES, CLASSIC_CHARACTERS, CLASSIC_MAGIC, CLASSIC_MONSTERS, CLASSIC_TREASURES,
    ADVANCED_CHARACTERS, ADVANCED_MAGIC, ADVANCED_MONSTERS, ADVANCED_TREASURES,
)

REFUSED_COVERS: Mapping[str, str] = {
    "rules tome": "Classic Fantasy Rules Tome",
    "player\u2019s tome": "Advanced Player's Tome",
}
"""Cover text of the one-volume books, and their names. Their page numbers differ from the booklets that the rule index cites."""


def recognise(pages: Sequence[Page], specs: Sequence[BookSpec] = SPECS) -> BookSpec:
    return recognise_front(pages[:FRONT_PAGES], lambda: len(pages), specs)


def recognise_front(
    front_pages: Sequence[Page], page_count: Callable[[], int], specs: Sequence[BookSpec] = SPECS,
) -> BookSpec:
    """`recognise` from the first `FRONT_PAGES` pages alone. `page_count` is called only for a cover that matches."""
    cover = " ".join(front_pages[0].text.split()).casefold() if front_pages else ""
    for marker, name in REFUSED_COVERS.items():
        if cover.startswith(marker):
            raise RefusedBookError(
                f"{name}, {page_count()} pages: its page numbers differ from the booklets that the rule index cites"
            )
    front = " ".join(page.text for page in front_pages[:FRONT_PAGES]).casefold()
    reasons = []
    for spec in specs:
        if not cover.startswith(spec.title):
            continue
        missing = [m for m in spec.markers if m not in front]
        if missing:
            reasons.append(f"{spec.name}: the first pages lack {', '.join(repr(m) for m in missing)}")
        elif (count := page_count()) != spec.page_count:
            raise RefusedBookError(f"{spec.name}: {count} pages, expected {spec.page_count}: another printing?")
        else:
            return spec
    raise UnrecognisedBookError("not a supported OSE booklet" + (f" ({'; '.join(reasons)})" if reasons else ""))
