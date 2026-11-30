"""Lookups on `state["party"]["members"]` and the fight's monsters, shared by every plugin."""
from typing import Any

from .errors import IllegalActionError

__all__ = ["hit_points", "member", "monster_label", "set_hit_points", "standing"]


def member(state: dict[str, Any], name: str) -> dict[str, Any]:
    """The party member called `name`, or `IllegalActionError`."""
    for candidate in state["party"]["members"]:
        if candidate["name"] == name:
            return candidate
    raise IllegalActionError(f"no party member named '{name}'")


def standing(state: dict[str, Any]) -> list[dict[str, Any]]:
    """The party members with hit points left."""
    return [m for m in state["party"]["members"] if hit_points(m, missing=1) > 0]


def monster_label(monster: dict[str, Any]) -> str:
    """How the log names a monster: its name and id, such as "goblin m1"."""
    return f"{monster['name']} {monster['id']}"


def hit_points(creature: dict[str, Any], missing: int = 0) -> int:
    """The current hit points of a party member or a monster, or `missing` when it has none.

    A member's `hp` is a track, `{value, max}`. A monster keeps `hp` and `max_hp` as numbers.
    """
    hp = creature.get("hp")
    if hp is None:
        return missing
    return hp["value"] if isinstance(hp, dict) else hp


def set_hit_points(creature: dict[str, Any], value: int) -> int:
    """Set the hit points of `creature` between 0 and its maximum and return them."""
    hp = creature["hp"]
    if isinstance(hp, dict):
        hp["value"] = max(0, min(value, hp["max"]))
        return hp["value"]
    top = creature.get("max_hp")
    creature["hp"] = max(0, min(value, top) if top is not None else value)
    return creature["hp"]
