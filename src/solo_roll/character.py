"""OSE character generation: 3d6 down the line, class hit die, CON-modified HP."""
from .dice import parse_dice, roll_dice
from .rng import DiceSource

__all__ = ["ABILITIES", "CharacterError", "CLASS_HIT_DICE", "CLASS_REQUIREMENTS", "CLASS_SAVES", "SAVE_TABLES", "SAVES", "UNARMORED_AC", "ability_modifier", "class_saves", "qualifying_classes", "roll_abilities", "roll_character", "unmet_requirements"]


class CharacterError(Exception):
    """An unknown class or an ability score off the modifier table."""


ABILITIES = ("STR", "INT", "WIS", "DEX", "CON", "CHA")

# Bard is Advanced Fantasy (Advanced Player's Tome p34); the rest are Classic Fantasy.
CLASS_HIT_DICE = {
    "Bard": "d6", "Cleric": "d6", "Dwarf": "d8", "Elf": "d6", "Fighter": "d8",
    "Halfling": "d6", "Magic-User": "d4", "Thief": "d4",
}

SAVES = ("death", "wands", "paralysis", "breath", "spells")

# Saving throw targets by level (OSE Classic Fantasy: Characters, class tables), in `SAVES` order. Each row is
# `(first level, targets)` and holds until the next row. The Bard row (Advanced Fantasy) is the Thief row.
_THIEF_SAVES = ((1, (13, 14, 13, 16, 15)), (5, (12, 13, 11, 14, 13)), (9, (10, 11, 9, 12, 10)), (13, (8, 9, 7, 10, 8)))
_SMALL_SAVES = ((1, (8, 9, 10, 13, 12)), (4, (6, 7, 8, 10, 10)), (7, (4, 5, 6, 7, 8)), (10, (2, 3, 4, 4, 6)))
SAVE_TABLES = {
    "Bard": _THIEF_SAVES,
    "Cleric": ((1, (11, 12, 14, 16, 15)), (5, (9, 10, 12, 14, 12)), (9, (6, 7, 9, 11, 9)), (13, (3, 5, 7, 8, 7))),
    "Dwarf": _SMALL_SAVES,
    "Elf": ((1, (12, 13, 13, 15, 15)), (4, (10, 11, 11, 13, 12)), (7, (8, 9, 9, 10, 10)), (10, (6, 7, 8, 8, 8))),
    "Fighter": ((1, (12, 13, 14, 15, 16)), (4, (10, 11, 12, 13, 14)), (7, (8, 9, 10, 10, 12)), (10, (6, 7, 8, 8, 10)),
                (13, (4, 5, 6, 5, 8))),
    "Halfling": _SMALL_SAVES[:3],
    "Magic-User": ((1, (13, 14, 13, 16, 15)), (6, (11, 12, 11, 14, 12)), (11, (8, 9, 8, 11, 8))),
    "Thief": _THIEF_SAVES,
}


def class_saves(character_class: str, level: int) -> dict[str, int]:
    """The saving throw targets of `character_class` at `level`. A level past the table keeps its last row."""
    targets = next(t for first, t in reversed(SAVE_TABLES[character_class]) if level >= first or first == 1)
    return dict(zip(SAVES, targets, strict=True))


CLASS_SAVES = {c: class_saves(c, 1) for c in SAVE_TABLES}
"""Level 1 saving throw targets by class."""

UNARMORED_AC = 9
"""Descending armor class of a character with no armor (OSE Classic Fantasy: Characters)."""

# Minimum ability scores (OSE Classic Fantasy Characters, p10-13; Bard from
# Advanced Fantasy).
CLASS_REQUIREMENTS = {
    "Bard": {"DEX": 9, "INT": 9}, "Dwarf": {"CON": 9}, "Elf": {"INT": 9},
    "Halfling": {"CON": 9, "DEX": 9},
}

# OSE Classic Fantasy: Characters, p13. The same bands serve STR melee, WIS magic
# saves, DEX, and CON hit points. CHA reactions use a flatter spread.
MODIFIER_BANDS = ((3, 3, -3), (4, 5, -2), (6, 8, -1), (9, 12, 0),
                  (13, 15, 1), (16, 17, 2), (18, 18, 3))
CHA_REACTION_BANDS = ((3, 3, -2), (4, 5, -1), (6, 8, -1), (9, 12, 0),
                      (13, 15, 1), (16, 17, 1), (18, 18, 2))


def ability_modifier(score: int, ability: str = "STR") -> int:
    bands = CHA_REACTION_BANDS if ability.upper() == "CHA" else MODIFIER_BANDS
    for low, high, modifier in bands:
        if low <= score <= high:
            return modifier
    raise CharacterError(f"ability score out of range: {score}")


def roll_abilities(dice: DiceSource) -> dict[str, int]:
    """Roll 3d6 for each ability in `ABILITIES` order."""
    return {ability: roll_dice(parse_dice("3d6"), dice)["total"] for ability in ABILITIES}


def unmet_requirements(scores: dict[str, int], character_class: str) -> list[str]:
    return [f"{ability} {minimum} (rolled {scores[ability]})"
            for ability, minimum in CLASS_REQUIREMENTS.get(character_class, {}).items()
            if scores[ability] < minimum]


def qualifying_classes(scores: dict[str, int]) -> list[str]:
    return sorted(c for c in CLASS_HIT_DICE if not unmet_requirements(scores, c))


def roll_character(dice: DiceSource, character_class: str = "Fighter", abilities: dict[str, int] | None = None) -> dict:
    """Roll a character of `character_class`. `abilities` reuses earlier scores instead of rolling new ones."""
    if character_class not in CLASS_HIT_DICE:
        raise CharacterError(
            f"unknown class '{character_class}' — "
            f"one of {', '.join(sorted(CLASS_HIT_DICE))}"
        )

    scores = dict(abilities) if abilities is not None else roll_abilities(dice)
    unmet = unmet_requirements(scores, character_class)

    hit_die = CLASS_HIT_DICE[character_class]
    hp_roll = roll_dice(parse_dice(hit_die), dice)["total"]
    con = ability_modifier(scores["CON"], "CON")
    return {
        "class": character_class,
        "hit_die": hit_die,
        "abilities": scores,
        # INT has no ability modifier in OSE, so it is not listed.
        "modifiers": {a: ability_modifier(s, a) for a, s in scores.items() if a != "INT"},
        "eligible": not unmet,
        "unmet_requirements": unmet,
        "hit_point_roll": hp_roll,
        "constitution_modifier": con,
        "hit_points": max(1, hp_roll + con),  # always at least 1 per Hit Die
    }
