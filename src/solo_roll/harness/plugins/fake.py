"""The fake test ruleset: the smallest ruleset that proves the web app draws a character sheet from field specs alone.

It is hidden from the library list, and a campaign uses it by its name, `fake`.
"""
from typing import Any

from ..errors import IllegalActionError
from ..registry import CommandContext, Event, Registry

__all__ = ["FakeRuleset"]

MEMBER_FIELDS = {
    "name": {"type": "string", "label": "Name", "edit": "free"},
    "grit": {"type": "track", "label": "Grit", "edit": "correction", "card": True, "min": 0},
    "pack": {
        "type": "list", "label": "Pack", "edit": "correction", "row_key": "name",
        "fields": {
            "name": {"type": "string", "label": "Item"},
            "count": {"type": "integer", "label": "Count"},
            "wear": {"type": "track", "label": "Wear", "min": 0},
        },
    },
}


class FakeRuleset:
    name = "fake"
    kind = "ruleset"
    hidden = True

    def register(self, registry: Registry) -> None:
        registry.add_member_fields(self, MEMBER_FIELDS)
        registry.add_procedure(
            "make_character", _make_character, label="Make a character",
            inputs={"character_name": {"type": "string", "label": "Name"}},
        )
        registry.set_creation_procedure(self, "make_character")


def _make_character(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    name = command["inputs"]["character_name"].strip()
    members = state["party"]["members"]
    if not name:
        raise IllegalActionError("a character needs a name")
    if any(m["name"] == name for m in members):
        raise IllegalActionError(f"the party already has a character named '{name}'")
    members.append({"name": name, "grit": {"value": 3, "max": 3}, "pack": []})
    return [{"type": "character_created", "member": name, "text": f"{name} joins the party."}]
