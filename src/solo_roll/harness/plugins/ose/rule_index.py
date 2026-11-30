"""The OSE rule index (ADR 0008): the book, section and pages of each rule that an OSE card cites.

It holds names and page numbers only. The text lives in the player's rules library, under `ose/`.
"""
from typing import Any

from ...rules import TOOLKIT_BOOK

__all__ = ["RULES"]

ADVENTURES = "Old-School Essentials Classic Fantasy: Adventures"
CHARACTERS = "Old-School Essentials Classic Fantasy: Characters"


def _book(book: str, file: str, section: str, pages: str) -> dict[str, Any]:
    return {"book": book, "section": section, "pages": pages, "file": file, "heading": section}


def _adventures(section: str, pages: str) -> dict[str, Any]:
    return _book(ADVENTURES, "adventures.md", section, pages)


RULES: dict[str, dict[str, Any]] = {
    "ose.creating_a_character": _book(CHARACTERS, "characters.md", "Creating a Character", "10-11"),
    "ose.ability_checks": _adventures("Ability Checks", "8"),
    "ose.damage": _adventures("Damage, Healing, and Death", "8"),
    "ose.saving_throws": _adventures("Saving Throws", "9"),
    "ose.doors": _adventures("Doors", "12"),
    "ose.searching": _adventures("Searching", "13"),
    "ose.wandering_monsters": _adventures("Wandering Monsters", "13"),
    "ose.initiative": _adventures("Initiative", "26"),
    "ose.attack_rolls": _adventures("Attack Rolls", "27"),
    "ose.ascending_ac": _adventures("Ascending Armour Class (Optional Rule)", "27"),
    "ose.wandering_check": {
        "book": TOOLKIT_BOOK, "section": "Wandering check", "pages": None,
        "about": "Every few dungeon turns the toolkit rolls a die against the chance of the map. "
                 "On a hit it rolls the monster, the distance, surprise and the reaction from the campaign's tables.",
        "uses": ["ose.wandering_monsters"],
    },
}
