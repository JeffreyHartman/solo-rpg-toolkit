"""The rule index (ADR 0008) and the citation of each mechanics card.

A plugin registers its rules by key. Each rule is

  book, section  names only, never book text
  pages          the pages in the book, for example "26" or "12-13"; None for a procedure the toolkit builds
  file, heading  where its text lives in the local rules library; required when `pages` is set
  about          the toolkit's own text for a rule with no pages, which it requires
  uses           optional keys of the book rules that a toolkit procedure uses

A card cites a rule by key: its own `rule`, else the rule that its `procedure` registered.
The engine replaces the key with `cite: {rule, book, section, pages}`. A card may carry
`detail`, a line with the numbers of this roll.
"""
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

from .errors import PluginError

__all__ = ["TOOLKIT_BOOK", "TOOLKIT_RULES", "Rule", "cite_cards", "parse_rules"]

TOOLKIT_BOOK = "Solo RPG Toolkit"
"""The book of a rule with no pages: a procedure that the toolkit builds."""

TOOLKIT_RULES: dict[str, dict[str, Any]] = {
    "toolkit.edit": {
        "book": TOOLKIT_BOOK, "section": "Referee edit", "pages": None,
        "about": "The Referee changes the state with no roll and gives a reason. The engine applies the change.",
    },
    "toolkit.set_field": {
        "book": TOOLKIT_BOOK, "section": "Player edit", "pages": None,
        "about": "The player corrects a field on the character sheet. The card keeps the old and the new value.",
    },
    "toolkit.place_party": {
        "book": TOOLKIT_BOOK, "section": "Place the party", "pages": None,
        "about": "The Referee puts the party in an area of a map. That map becomes the active map.",
    },
}
"""The rules of the cards that the engine itself makes. The engine adds them to every registry."""

_KEYS = {"book", "section", "pages", "file", "heading", "about", "uses"}


@dataclass(frozen=True)
class Rule:
    key: str
    book: str
    section: str
    pages: str | None
    file: str | None = None
    heading: str | None = None
    about: str | None = None
    uses: tuple[str, ...] = ()
    plugin: str | None = None
    """The plugin that registered it, whose folder in the rules library holds `file`. None for a toolkit rule."""

    def cite(self) -> dict[str, Any]:
        """The citation a card carries."""
        return {"rule": self.key, "book": self.book, "section": self.section, "pages": self.pages}


def parse_rules(specs: Mapping[str, Mapping[str, Any]]) -> dict[str, Rule]:
    """Check rule specs, `key -> spec`, and return them as rules. Raises `PluginError` for a bad spec."""
    rules: dict[str, Rule] = {}
    for key, spec in specs.items():
        extra = set(spec) - _KEYS
        if extra:
            raise PluginError(f"rule '{key}': unknown keys {sorted(extra)}; a rule index holds names and pages only")
        for name in ("book", "section"):
            if not _text(spec.get(name)):
                raise PluginError(f"rule '{key}' needs a {name}")
        pages = spec.get("pages")
        if pages is None:
            if not _text(spec.get("about")):
                raise PluginError(f"rule '{key}' has no pages, so it needs an about text")
        elif not _text(pages):
            raise PluginError(f"rule '{key}': pages must be a string such as \"12-13\", got {pages!r}")
        elif not (_text(spec.get("file")) and _text(spec.get("heading"))):
            raise PluginError(f"rule '{key}' has pages, so it needs the file and the heading of its text")
        rules[key] = Rule(
            key, spec["book"], spec["section"], pages, spec.get("file"), spec.get("heading"), spec.get("about"),
            tuple(spec.get("uses", ())),
        )
    return rules


def cite_cards(rules: Mapping[str, Rule], card_rules: Mapping[str, str], events: Iterable[dict[str, Any]]) -> None:
    """Give each mechanics card in `events` its citation in place. Raises `PluginError` for a card that cannot cite."""
    for card in events:
        if card.get("type") != "mechanics":
            continue
        name = card.get("procedure")
        if "source" in card:
            raise PluginError(f"the card of '{name}' carries a free source string; cite a rule key")
        key = card.pop("rule", None) or card_rules.get(name or "")
        if key is None:
            raise PluginError(f"the card of '{name}' cites no rule, and '{name}' registers none")
        if key not in rules:
            raise PluginError(f"the card of '{name}' cites rule '{key}', which no rule index holds")
        card["cite"] = rules[key].cite()


def _text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())
