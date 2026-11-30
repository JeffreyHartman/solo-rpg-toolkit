"""The fake test ruleset: the smallest ruleset that proves the web app draws a character sheet from field specs alone.

It is hidden from the library list, and a campaign uses it by its name, `fake`.
"""
from ..registry import Registry

__all__ = ["FakeRuleset"]

MEMBER_FIELDS = {
    "name": {"type": "string", "label": "Name", "edit": "correction"},
    "grit": {"type": "track", "label": "Grit", "edit": "correction", "card": True, "min": 0},
}


class FakeRuleset:
    name = "fake"
    kind = "ruleset"
    hidden = True

    def register(self, registry: Registry) -> None:
        registry.add_member_fields(self, MEMBER_FIELDS)
