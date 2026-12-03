"""Reads `pdftohtml -xml` output into pages of positioned text fragments.

Each `<text>` element becomes a `Frag` with its font, position and styled segments. Nothing here
knows about a particular book.
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field

__all__ = ["Frag", "LayoutError", "Page", "Segment", "parse_pdftohtml"]

_SUBSET_PREFIX = re.compile(r"^[A-Z]{6}\+")


class LayoutError(Exception):
    """Raised when the extractor output is not pdftohtml XML."""


@dataclass(frozen=True)
class Segment:
    text: str
    bold: bool = False
    italic: bool = False


@dataclass(frozen=True)
class Frag:
    top: int
    left: int
    width: int
    height: int
    size: int
    family: str
    segments: tuple[Segment, ...]

    @property
    def text(self) -> str:
        return "".join(s.text for s in self.segments)

    @property
    def font(self) -> tuple[str, int]:
        return (self.family, self.size)

    @property
    def right(self) -> int:
        return self.left + self.width


@dataclass
class Page:
    number: int
    width: int
    height: int
    frags: list[Frag] = field(default_factory=list)

    @property
    def text(self) -> str:
        return " ".join(f.text for f in self.frags)


def parse_pdftohtml(xml: str) -> list[Page]:
    try:
        root = ET.fromstring(xml.encode("utf-8"))
    except ET.ParseError as exc:
        raise LayoutError(f"not pdftohtml XML: {exc}") from exc
    if root.tag != "pdf2xml":
        raise LayoutError("not pdftohtml XML: root element is not pdf2xml")
    try:
        return _pages(root)
    except ValueError as exc:
        raise LayoutError(f"not pdftohtml XML: {exc}") from exc


def _pages(root: ET.Element) -> list[Page]:
    fonts = {
        spec.get("id"): (_SUBSET_PREFIX.sub("", spec.get("family", "")), int(spec.get("size", "0")))
        for spec in root.iter("fontspec")
    }
    pages = []
    for node in root.iter("page"):
        page = Page(int(node.get("number", "0")), int(node.get("width", "0")), int(node.get("height", "0")))
        for text in node.iter("text"):
            family, size = fonts.get(text.get("font"), ("", 0))
            page.frags.append(Frag(
                int(text.get("top", "0")), int(text.get("left", "0")),
                int(text.get("width", "0")), int(text.get("height", "0")),
                size, family, tuple(_segments(text, False, False)),
            ))
        pages.append(page)
    return pages


def _segments(node: ET.Element, bold: bool, italic: bool):
    if node.text:
        yield Segment(node.text, bold, italic)
    for child in node:
        yield from _segments(child, bold or child.tag == "b", italic or child.tag == "i")
        if child.tail:
            yield Segment(child.tail, bold, italic)
