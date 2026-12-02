"""The fake test ruleset: the smallest ruleset that proves the web app draws a character sheet and a card from plugin data alone.

It is left out of the plugin lists of the Main menu, and a campaign uses it by its name, `fake`.
"""
from typing import Any

from .. import party
from ..errors import IllegalActionError
from ..registry import CommandContext, Event, Registry

__all__ = ["FakeRuleset"]

MEMBER_FIELDS = {
    "name": {"type": "string", "label": "Name", "edit": "free"},
    "grit": {
        "type": "track", "label": "Grit", "edit": "correction", "card": True, "min": 0,
        "roll": {"procedure": "push", "member": "member"},
    },
    "pack": {
        "type": "list", "label": "Pack", "edit": "correction", "row_key": "name",
        "fields": {
            "name": {"type": "string", "label": "Item"},
            "count": {"type": "integer", "label": "Count"},
            "wear": {"type": "track", "label": "Wear", "min": 0},
        },
    },
}

PUSH_OUTCOMES = [
    {"id": "strong", "label": "Strong hit", "tone": "good"},
    {"id": "weak", "label": "Weak hit", "tone": "mixed"},
    {"id": "miss", "label": "Miss", "tone": "bad"},
]
LABELS = {o["id"]: o["label"] for o in PUSH_OUTCOMES}
PUSH_RANGES = [{"outcome": "strong", "min": 5, "max": 6}, {"outcome": "weak", "min": 3, "max": 4},
               {"outcome": "miss", "min": 1, "max": 2}]

RULES = {"fake.push": {"book": "Fake Rules", "section": "Pushing On", "pages": "3", "file": "fake.md", "heading": "Pushing On"}}
"""One rule index entry. No book exists; the rules library of a test holds a synthetic `fake.md`."""


class FakeRuleset:
    name = "fake"
    kind = "ruleset"
    hidden = True

    def register(self, registry: Registry) -> None:
        registry.add_rules(RULES)
        registry.add_member_fields(self, MEMBER_FIELDS)
        registry.add_procedure(
            "make_character", _make_character, label="Make a character",
            inputs={"character_name": {"type": "string", "label": "Name"}},
        )
        registry.set_creation_procedure(self, "make_character")
        registry.add_procedure(
            "push", push, label="Push on", inputs={"member": {"type": "string", "label": "Character"}},
            outcomes=PUSH_OUTCOMES, rule="fake.push",
        )


def _make_character(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    name = command["inputs"]["character_name"].strip()
    members = state["party"]["members"]
    if not name:
        raise IllegalActionError("a character needs a name")
    if any(m["name"] == name for m in members):
        raise IllegalActionError(f"the party already has a character named '{name}'")
    members.append({"name": name, "grit": {"value": 3, "max": 3}, "pack": []})
    return [{"type": "character_created", "member": name, "text": f"{name} joins the party."}]


def push(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    """Roll a d6: 5 or 6 is a strong hit, 3 or 4 a weak hit, and 1 or 2 a miss."""
    member = party.member(state, command["inputs"]["member"])
    roll = ctx.dice.roll(1, 6)
    outcome = next(r["outcome"] for r in PUSH_RANGES if r["min"] <= roll <= r["max"])
    return [{
        "type": "mechanics", "procedure": "push", "outcome": outcome, "dice": "d6", "rolls": [roll], "total": roll,
        "ranges": [dict(r) for r in PUSH_RANGES], "detail": "d6, no modifier",
        "text": f"{member['name']} pushes on: rolled {roll}. {LABELS[outcome]}.",
    }]
