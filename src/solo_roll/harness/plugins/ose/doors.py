"""The OSE closed-door procedure: the strongest member tries to force the door with a d6, and a door that holds costs a turn."""
from typing import Any

from ...registry import CommandContext, Event, Registry
from . import checks, dungeon_turn

__all__ = ["force_door", "register"]

FORCE_CHANCE = ((8, 1), (12, 2), (15, 3), (17, 4))
"""`(highest STR, chance in 6)` from the OSE ability score table, lowest first. A higher STR has a 5-in-6 chance."""
DEFAULT_STR = 10
"""The STR of a party with no score on record: an average score."""


def register(registry: Registry, plugin: Any) -> None:
    registry.add_door_procedure(
        plugin, "closed", "force_door", force_door, label="Force the door", outcomes=checks.CHECK_OUTCOMES,
        rule="ose.doors",
    )
    registry.add_trigger("door_held", dungeon_turn.move_trigger)


def force_door(state: dict[str, Any], attempt: Event, ctx: CommandContext) -> tuple[bool, list[Event]]:
    """Roll a d6 for the member with the highest STR; a roll at or under their chance opens the door."""
    scored = [(m.get("abilities", {}).get("STR"), m["name"]) for m in state["party"]["members"]]
    scored = [(score, name) for score, name in scored if score is not None]
    score, who = max(scored) if scored else (DEFAULT_STR, "The party")
    chance = next((c for top, c in FORCE_CHANCE if score <= top), 5)
    roll = ctx.dice.roll(1, 6)
    opened = roll <= chance
    return opened, [{
        "type": "mechanics",
        "procedure": "force_door",
        "outcome": "success" if opened else "failure",
        "dice": "d6",
        "rolls": [roll],
        "total": roll,
        "target": {"value": chance, "compare": "<=", "source": f"{chance}-in-6 for STR {score}"},
        "ranges": [{"outcome": "success", "max": chance}, {"outcome": "failure", "min": chance + 1}],
        "detail": f"d6 {roll} vs {chance}-in-6 for STR {score}",
        "text": f"{who} forces the {attempt['label']}: rolled {roll}, needs {chance} or less. "
                f"{'Success' if opened else 'Failure'}.",
    }]
