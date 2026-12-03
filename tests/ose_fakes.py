"""Builds small synthetic pdftohtml XML for the OSE import tests. It holds no book text."""
from __future__ import annotations

from solo_roll.ose_import.spec import BookSpec

H1 = ("CouncilOT", 51)
H2 = ("FuturaCon-Bol", 21)
H3 = ("FuturaCon-Bol", 18)
BODY = ("MinionPro", 15)
BANNER = ("CouncilOT", 90)
FOLIO = ("MinionPro-Semibold", 14)

FONTS = {font: str(i) for i, font in enumerate([H1, H2, H3, BODY, BANNER, FOLIO])}

SPEC = BookSpec(
    name="Fake Booklet",
    file="fake.md",
    page_count=6,
    title="fake title",
    markers=("fake contents",),
    skip_pages=frozenset({1, 2}),
    heading_fonts={H1: 1, H2: 2, H3: 3},
    ignore_fonts=frozenset({BANNER}),
)


def text(top: int, left: int, content: str, font=BODY, width: int = 100, height: int = 20) -> str:
    return (
        f'<text top="{top}" left="{left}" width="{width}" height="{height}" '
        f'font="{FONTS[font]}">{content}</text>'
    )


def page(number: int, *items: str, width: int = 629, height: int = 892) -> str:
    return (
        f'<page number="{number}" position="absolute" top="0" left="0" height="{height}" width="{width}">'
        + "".join(items) + "</page>"
    )


def document(*pages: str) -> str:
    specs = "".join(
        f'<fontspec id="{i}" size="{size}" family="ABCDEF+{family}" color="#000000"/>'
        for (family, size), i in ((font, int(i)) for font, i in FONTS.items())
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?><pdf2xml producer="poppler" version="26.11.0">'
        + specs + "".join(pages) + "</pdf2xml>"
    )


def booklet(*body: str, count: int = 6) -> str:
    """A document of `count` pages whose first pages carry the fake spec's markers and whose page 3 holds `body`."""
    front = [
        page(1, text(10, 40, "Fake Title")),
        page(2, text(10, 40, "Fake Contents")),
    ]
    rest = [page(n) for n in range(4, count + 1)]
    return document(*front, page(3, *body), *rest)


def front_pages(spec: BookSpec, cover: str | None = None) -> list[str]:
    """The first pages of a document that carries `spec`'s cover title and markers, then blank pages up to its page count."""
    marks = " ".join(spec.markers)
    return [
        page(1, text(10, 40, cover if cover is not None else spec.title.title())),
        page(2, text(10, 40, marks)),
    ]


def booklet_of(spec: BookSpec, *body: str, count: int | None = None, cover: str | None = None) -> str:
    """A document of the spec's page count (or `count`) whose page 6, the first kept page, holds `body`."""
    n = spec.page_count if count is None else count
    return document(
        *front_pages(spec, cover), *(page(i, *(body if i == 6 else ())) for i in range(3, n + 1)),
    )
