"""The OSE `create_character` procedure: 3d6 in order, a class hit die, and a name from the player."""
from typing import Any

from ....character import (
    ABILITIES,
    CLASS_HIT_DICE,
    CLASS_SAVES,
    SAVES,
    UNARMORED_AC,
    class_saves,
    qualifying_classes,
    roll_abilities,
    roll_character,
    unmet_requirements,
)
from ...errors import IllegalActionError
from ...light import LIGHT
from ...registry import CommandContext, Event

__all__ = ["CLASSES", "CREATE_CHARACTER_INPUTS", "CREATE_CHARACTER_OUTCOMES", "MEMBER_FIELDS", "create_character", "derive_member"]

CLASSES = ["Fighter", "Cleric", "Magic-User", "Thief", "Dwarf", "Elf", "Halfling", "Bard"]
"""Every class in `CLASS_HIT_DICE`, in the order the creation form lists them."""

CREATE_CHARACTER_INPUTS: dict[str, dict[str, Any]] = {
    "class": {"type": "string", "label": "Class", "choices": CLASSES},
    "character_name": {"type": "string", "label": "Name"},
    "description": {"type": "text", "label": "Description", "default": ""},
}

CREATE_CHARACTER_OUTCOMES = [
    {"id": "created", "label": "Character created", "tone": "good"},
    {"id": "kept", "label": "Scores kept", "tone": "mixed"},
]

MEMBER_FIELDS: dict[str, dict[str, Any]] = {
    "name": {"type": "string", "label": "Name", "edit": "free"},
    "class": {"type": "choice", "label": "Class", "edit": "correction", "card": True, "choices": CLASSES},
    "level": {"type": "integer", "label": "Level", "edit": "correction", "card": True},
    "hp": {"type": "track", "label": "Hit points", "edit": "correction", "card": True, "min": 0},
    "ac": {"type": "integer", "label": "Armor class", "edit": "correction", "card": True},
    "abilities": {
        "type": "group", "label": "Ability scores", "edit": "correction", "card": True, "parts": {a: a for a in ABILITIES},
        "roll": {"procedure": "ability_check", "member": "member", "part": "ability"},
    },
    "saves": {
        "type": "group", "label": "Saving throw targets", "edit": "derived", "parts": {s: s.capitalize() for s in SAVES},
        "roll": {"procedure": "saving_throw", "member": "member", "part": "save"},
    },
    "hit_die": {"type": "string", "label": "Hit die", "edit": "derived"},
    "description": {"type": "text", "label": "Description", "edit": "free"},
    "items": {
        "type": "list", "label": "Items", "edit": "correction", "row_key": "name",
        "fields": {"name": {"type": "string", "label": "Item"}, "quantity": {"type": "integer", "label": "Quantity", "default": 1}},
    },
}


def derive_member(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
    """Recalculate `saves` and `hit_die` of the member whose class or level a `set_field` card changed."""
    if event.get("procedure") != "set_field" or event.get("field") not in ("class", "level"):
        return []
    member = next((m for m in state["party"]["members"] if m["name"] == event.get("who")), None)
    if member is None:
        return []
    member["saves"] = class_saves(member["class"], member["level"])
    member["hit_die"] = CLASS_HIT_DICE[member["class"]]
    return []


def create_character(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    """Roll a character with `roll_character` and add it to the party.

    The command inputs are `class`, `character_name` and an optional `description`.
    Scores that miss the class minimums are kept in `state["kept_roll"]` and reused by the next
    command, so a failed roll cannot be rerolled; a successful creation clears them. While scores
    are kept, a class they do not allow is refused with `IllegalActionError`.
    """
    inputs = command["inputs"]
    name = str(inputs.get("character_name") or "").strip()
    character_class = inputs.get("class")
    members = state["party"]["members"]
    if not name:
        raise IllegalActionError("a character needs a name")
    if any(m["name"] == name for m in members):
        raise IllegalActionError(f"the party already has a character named '{name}'")

    kept = state.get("kept_roll")
    scores = dict(kept["abilities"]) if kept else roll_abilities(ctx.dice)
    unmet = unmet_requirements(scores, character_class)
    if unmet:
        qualifies = qualifying_classes(scores)
        listed = ", ".join(f"{a} {v}" for a, v in scores.items())
        if kept:
            raise IllegalActionError(
                f"{character_class} needs {', '.join(unmet)}. "
                f"The kept scores are {listed}; choose one of: {', '.join(qualifies)}."
            )
        state["kept_roll"] = {"abilities": scores, "qualifies_for": qualifies}
        return [
            {
                "type": "mechanics",
                "text": (
                    f"Rolled {listed}. Cannot be a {character_class}: needs {', '.join(unmet)}. "
                    f"These scores are kept; choose one of: {', '.join(qualifies)}."
                ),
                "procedure": "create_character",
                "dice": "3d6 x6",
                "rolls": [scores[a] for a in ABILITIES],
                "outcome": "kept",
                "detail": "3d6 for each ability, in order",
            }
        ]
    rolled = roll_character(ctx.dice, character_class, abilities=scores)
    state["kept_roll"] = None

    abilities = rolled["abilities"]
    members.append(
        {
            "name": name,
            "class": character_class,
            "level": 1,
            "description": str(inputs.get("description") or "").strip(),
            "abilities": abilities,
            "saves": dict(CLASS_SAVES[character_class]),
            "ac": UNARMORED_AC,
            "hit_die": rolled["hit_die"],
            "hp": {"value": rolled["hit_points"], "max": rolled["hit_points"]},
        }
    )
    for source in state.get(LIGHT, []):
        source["bearer"] = source["bearer"] or name
    scores = ", ".join(f"{a} {v}" for a, v in abilities.items())
    return [
        {
            "type": "mechanics",
            "text": f"Rolled {name} the {character_class}: {scores}; {rolled['hit_die']} hit die gave {rolled['hit_points']} HP.",
            "procedure": "create_character",
            "dice": "3d6 x6",
            "rolls": list(abilities.values()),
            "total": rolled["hit_points"],
            "outcome": "created",
            "detail": f"3d6 for each ability, in order; hit die {rolled['hit_die']}",
        },
        {"type": "character_created", "member": name, "text": f"{name} the {character_class} joins the party."},
    ]
