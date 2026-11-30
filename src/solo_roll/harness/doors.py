"""Doors on connections and links (ADR 0006): the step through a door, the door actions, and the door the player sees.

A door is `{"state": "open" | "closed" | "locked", "lock_known"?: bool, "secret"?, "trap"?}` under the key `door`
of a connection or a link, its carrier. A carrier with no `door` is an open gap. The functions here take the
carrier itself, so a link door works like a connection door.
"""
from dataclasses import dataclass, field
from typing import Any

from .errors import DoorLockedError, IllegalActionError
from .registry import CommandContext, DoorProcedure, Event

__all__ = [
    "CLOSE", "DOOR_STATES", "DoorRules", "door_problems", "open_way", "player_door", "secret_unfound", "shown_state",
]

DOOR_STATES = ("open", "closed", "locked")
CLOSE = "close"
"""The door action that closes an open door, with no roll and no card."""


def shown_state(door: dict[str, Any] | None) -> str | None:
    """The state the player sees: a locked door looks closed until the party knows of the lock. None for no door."""
    if door is None:
        return None
    if door["state"] == "locked" and not door.get("lock_known"):
        return "closed"
    return door["state"]


def secret_unfound(door: dict[str, Any] | None) -> bool:
    """True for a secret door that the party has not found: the player does not see its connection."""
    return door is not None and door.get("secret") == "hidden"


def open_way(door: dict[str, Any] | None) -> bool:
    """True when a route may pass the carrier of `door`: no door, or an open door that is not an unfound secret."""
    return door is None or (door["state"] == "open" and not secret_unfound(door))


def player_door(door: dict[str, Any]) -> dict[str, Any]:
    """The door as the player view carries it: only its shown state."""
    return {"state": shown_state(door)}


def door_problems(owner: str, door: Any) -> list[str]:
    """What is wrong with the `door` of the connection or link `owner`, for the structure check of a map."""
    if not isinstance(door, dict) or door.get("state") not in DOOR_STATES:
        return [f"{owner} has a door with no state; give it a state of {', '.join(DOOR_STATES)}"]
    return []


def _name(carrier: dict[str, Any]) -> str:
    return carrier.get("label") or "door"


@dataclass(frozen=True)
class DoorRules:
    """The door procedures that the ruleset registered, by door state and name, and the context to run them with."""

    procedures: dict[str, dict[str, DoorProcedure]] = field(default_factory=dict)
    ctx: CommandContext | None = None

    def cross(self, state: dict[str, Any], carrier: dict[str, Any], attempt: Event) -> tuple[bool, list[Event]]:
        """Try the door of `carrier` before a step. Return whether the party passes, and the door events.

        `attempt` is the `moved` event that the step would emit. A closed door runs the closed-door procedure,
        or opens with no roll when the ruleset has none. A locked door that the party does not know of sets
        `lock_known` and holds the party. A door that the party knows is locked refuses the step.
        """
        door = carrier.get("door")
        if door is None or door["state"] == "open":
            return True, []
        where = {"map": attempt["map"], **_carrier_key(carrier)}
        if door["state"] == "locked":
            if door.get("lock_known"):
                raise DoorLockedError(f"the {_name(carrier)} is locked")
            door["lock_known"] = True
            return False, [{"type": "door_locked", **where, "text": f"The {_name(carrier)} is locked."}]
        events: list[Event] = []
        procedure = next(iter(self.procedures.get("closed", {}).values()), None)
        if procedure is not None:
            opened, events = procedure.handler(state, {**attempt, "label": _name(carrier), "door": dict(door)}, self.ctx)
            if not opened:
                return False, [*events, {"type": "door_held", **where, "text": f"The {_name(carrier)} does not open."}]
        door["state"] = "open"
        return True, [*events, {"type": "door_opened", **where, "text": f"The party opens the {_name(carrier)}."}]

    def act(self, state: dict[str, Any], carrier: dict[str, Any], action: Any, map_id: str) -> list[Event]:
        """Run the door action `action` on the door of `carrier`: `close`, or a locked-door procedure by name."""
        door = carrier.get("door")
        if door is None:
            raise IllegalActionError(f"the {_name(carrier)} has no door")
        where = {"map": map_id, **_carrier_key(carrier)}
        shown = shown_state(door)
        if action == CLOSE:
            if shown != "open":
                raise IllegalActionError(f"the {_name(carrier)} is not open")
            door["state"] = "closed"
            return [{"type": "door_closed", **where, "text": f"The party closes the {_name(carrier)}."}]
        procedure = self.procedures.get("locked", {}).get(action)
        if procedure is None:
            raise IllegalActionError(f"no door action '{action}'")
        if shown != "locked":
            raise IllegalActionError(f"the {_name(carrier)} is not a door the party knows is locked")
        unlocked, events = procedure.handler(state, {**where, "label": _name(carrier), "door": dict(door)}, self.ctx)
        if not unlocked:
            return events
        door["state"] = "closed"
        return [*events, {"type": "door_unlocked", **where, "text": f"The {_name(carrier)} is no longer locked."}]

    def actions(self, carrier: dict[str, Any], command: dict[str, Any]) -> list[dict[str, Any]]:
        """The door actions of `carrier` other than the step: `close` for an open door, each locked-door
        procedure for a door that the party knows is locked. `command` names the carrier in the door command."""
        shown = shown_state(carrier.get("door"))
        if shown == "open":
            return [_door_action(CLOSE, f"Close the {_name(carrier)}", command)]
        if shown == "locked":
            return [_door_action(name, p.label, command) for name, p in self.procedures.get("locked", {}).items()]
        return []


def _door_action(action: str, label: str, command: dict[str, Any]) -> dict[str, Any]:
    """A door action. A connection door names its connection in `door`, and a link door names its link in `link`,
    with `link:` in its id, so a link and a connection with one id do not share an action id."""
    if "link" in command:
        key = command["link"]
        return {"id": f"door:link:{key}:{action}", "label": label, "link": key, "command": {**command, "action": action}}
    key = command["connection"]
    return {"id": f"door:{key}:{action}", "label": label, "door": key, "command": {**command, "action": action}}


def _carrier_key(carrier: dict[str, Any]) -> dict[str, Any]:
    return {"link": carrier["id"]} if "target" in carrier else {"connection": carrier["id"]}
