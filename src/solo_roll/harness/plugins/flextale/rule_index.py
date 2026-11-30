"""The FlexTale rule index (ADR 0008): the section and pages of each QuickStart rule and table that a card cites.

It holds names and page numbers only. The text lives in the player's rules library, under `flextale/`.
"""
from typing import Any

__all__ = ["CARD_RULES", "RULES", "table_rule"]

BOOK = "FlexTale Solo Adventuring Toolkit"


def _section(section: str, pages: str) -> dict[str, Any]:
    return {"book": BOOK, "section": section, "pages": pages, "file": "quickstart.md", "heading": section}


RULES: dict[str, dict[str, Any]] = {
    "flextale.quickstart": _section("Quick Start", "23-27"),
    "flextale.simple_ai_outcomes": _section("Simple AI Outcomes", "27"),
    "flextale.simple_ai_targeting": _section("Simple AI Targeting", "27"),
    "flextale.map_generator": _section("QuickStart Map Generator", "29"),
    "flextale.hallway_encounter": _section("QuickStart Hallway Encounter", "30"),
    "flextale.chamber_encounter": _section("QuickStart Chamber Encounter", "31"),
    "flextale.dead_end_encounter": _section("QuickStart Dead End Encounter Generator", "32"),
    "flextale.trap": _section("QuickStart Trap Generator", "33-36"),
    "flextale.difficulty_class": _section("QuickStart Difficulty Class Generator", "37"),
    "flextale.obstacle": _section("QuickStart Obstacle Generator", "47-48"),
    "flextale.secret_door": _section("QuickStart Secret Door Generator", "49-50"),
    "flextale.treasure": _section("QuickStart Treasure Generator", "51"),
    "flextale.treasure_low_coin": _section("QuickStart Treasure, Low Coin Generator", "52"),
    "flextale.treasure_medium_coin": _section("QuickStart Treasure, Medium Coin Generator", "53"),
    "flextale.treasure_high_coin": _section("QuickStart Treasure, High Coin Generator", "54"),
    "flextale.treasure_low_gem": _section("QuickStart Treasure, Low Gem Generator", "55"),
    "flextale.treasure_medium_gem": _section("QuickStart Treasure, Medium Gem Generator", "56"),
    "flextale.treasure_high_gem": _section("QuickStart Treasure, High Gem Generator", "57"),
    "flextale.potion": _section("QuickStart Potion Generator", "58"),
    "flextale.mundane_items": _section("QuickStart Mundane Item Generator", "59"),
    "flextale.armor": _section("QuickStart Armor Generator", "60"),
    "flextale.weapon": _section("QuickStart Weapon Generator", "61"),
    "flextale.combat_encounter": _section("QuickStart Combat Encounter Generator", "62"),
}

CARD_RULES = {
    "map-generator": "flextale.map_generator",
    "encounter": "flextale.quickstart",
    "encounter-detail": "flextale.quickstart",
    "difficulty-class": "flextale.difficulty_class",
    "encounter_check": "flextale.quickstart",
    "simple-ai-action": "flextale.simple_ai_outcomes",
    "simple-ai-target": "flextale.simple_ai_targeting",
    "treasure": "flextale.treasure",
}
"""The rule each card `procedure` cites when the table it rolled has no rule of its own."""

_TABLE_RULES = sorted(
    ((key.removeprefix("flextale.").replace("_", "-"), key) for key in RULES),
    key=lambda pair: -len(pair[0]),
)


def table_rule(table: str) -> str | None:
    """The rule key of an imported QuickStart table, for example `quickstart/treasure-low-coin-a-osr`, or None."""
    slug = table.removeprefix("quickstart/")
    return next((key for prefix, key in _TABLE_RULES if slug.startswith(prefix + "-") or slug == prefix), None)
