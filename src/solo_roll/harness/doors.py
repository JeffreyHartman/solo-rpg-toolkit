"""Doors on connections and links (ADR 0006): the step through a door, the door actions, and the door the player sees.

A door is `{"state": "open" | "closed" | "locked", "lock_known"?: bool, "secret"?: "hidden" | "found",
"trap"?: {"state": "hidden" | "found" | "spent", "text": str, "resets"?: bool}}` under the key `door` of a
connection or a link, its carrier. A carrier with no `door` is an open gap. A trap springs when the party
passes a door whose trap is hidden, or sets off a found trap on purpose; it then becomes `found` if it
resets, else `spent`. The functions here take the
carrier itself, so a link door works like a connection door.
"""
from dataclasses import dataclass, field
from typing import Any

from .errors import DoorLockedError, IllegalActionError
from .registry import CommandContext, DoorProcedure, Event, wake

__all__ = [
    "CLOSE", "DOOR_STATES", "SECRET_STATES", "SPRING", "TRAP_STATES",
    "DoorRules", "carrier_key", "door_problems", "find", "open_way", "player_door", "secret_unfound", "shown_state",
]

DOOR_STATES = ("open", "closed", "locked")
SECRET_STATES = ("hidden", "found")
TRAP_STATES = ("hidden", "found", "spent")
CLOSE = "close"
"""The door action that closes an open door, with no roll and no card."""
SPRING = "spring"
"""The door action that sets off a found trap on purpose."""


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
    """The door as the player view carries it: its shown state, and its trap only when the trap is found."""
    trap = door.get("trap")
    if trap is not None and trap["state"] == "found":
        return {"state": shown_state(door), "trap": {"state": "found", "text": trap["text"]}}
    return {"state": shown_state(door)}


def door_problems(owner: str, door: Any) -> list[str]:
    """What is wrong with the `door` of the connection or link `owner`, for the structure check of a map."""
    if not isinstance(door, dict) or door.get("state") not in DOOR_STATES:
        return [f"{owner} has a door with no state; give it a state of {', '.join(DOOR_STATES)}"]
    problems = []
    if "secret" in door and door["secret"] not in SECRET_STATES:
        problems.append(f"{owner} has a door whose secret is not one of {', '.join(SECRET_STATES)}")
    trap = door.get("trap")
    if trap is not None and (
        not isinstance(trap, dict) or trap.get("state") not in TRAP_STATES or not isinstance(trap.get("text"), str)
    ):
        problems.append(f"{owner} has a door trap that needs a state of {', '.join(TRAP_STATES)} and a text")
    return problems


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
        if door is None:
            return True, []
        where = {"map": attempt["map"], **carrier_key(carrier)}
        hidden_trap = door.get("trap", {}).get("state") == "hidden"
        if door["state"] == "open":
            return True, _spring(carrier, where) if hidden_trap else []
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
        events.append({"type": "door_opened", **where, "text": f"The party opens the {_name(carrier)}."})
        return True, [*events, *(_spring(carrier, where) if hidden_trap else [])]

    def act(self, state: dict[str, Any], carrier: dict[str, Any], action: Any, map_id: str) -> list[Event]:
        """Run the door action `action` on the door of `carrier`: `close`, `spring` for a found trap, or a
        locked-door procedure by name."""
        door = carrier.get("door")
        if door is None:
            raise IllegalActionError(f"the {_name(carrier)} has no door")
        where = {"map": map_id, **carrier_key(carrier)}
        shown = shown_state(door)
        if action == CLOSE:
            if shown != "open":
                raise IllegalActionError(f"the {_name(carrier)} is not open")
            door["state"] = "closed"
            return [{"type": "door_closed", **where, "text": f"The party closes the {_name(carrier)}."}]
        if action == SPRING:
            if door.get("trap", {}).get("state") != "found":
                raise IllegalActionError(f"the party knows of no trap on the {_name(carrier)}")
            return _spring(carrier, where)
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
        procedure for a door that the party knows is locked, and `spring` for a found trap. `command` names
        the carrier in the door command."""
        door = carrier.get("door")
        shown = shown_state(door)
        found: list[dict[str, Any]] = []
        if shown == "open":
            found.append(_door_action(CLOSE, f"Close the {_name(carrier)}", command))
        elif shown == "locked":
            found += [_door_action(name, p.label, command) for name, p in self.procedures.get("locked", {}).items()]
        if door is not None and door.get("trap", {}).get("state") == "found":
            found.append(_door_action(SPRING, f"Set off the trap on the {_name(carrier)}", command))
        return found


def find(carrier: dict[str, Any], map_id: str) -> list[Event]:
    """Set the hidden secret door and the hidden trap of `carrier` to `found`, and return one event for each find."""
    door = carrier.get("door")
    if door is None:
        return []
    where = {"map": map_id, **carrier_key(carrier)}
    events: list[Event] = []
    if door.get("secret") == "hidden":
        door["secret"] = "found"
        events.append({"type": "secret_door_found", **where, "text": f"The search finds a secret door: the {_name(carrier)}."})
    trap = door.get("trap")
    if trap is not None and trap["state"] == "hidden":
        trap["state"] = "found"
        events.append({"type": "trap_found", **where, "text": f"The search finds a trap on the {_name(carrier)}: {trap['text']}"})
    return events


def _spring(carrier: dict[str, Any], where: dict[str, Any]) -> list[Event]:
    """Spring the trap on the door of `carrier`: it becomes `found` if it resets, else `spent`, and it wakes the Referee."""
    trap = carrier["door"]["trap"]
    trap["state"] = "found" if trap.get("resets") else "spent"
    return [
        {"type": "trap_sprung", **where, "text": f"A trap springs on the {_name(carrier)}: {trap['text']}"},
        wake(f"a trap springs on the {_name(carrier)}"),
    ]


def _door_action(action: str, label: str, command: dict[str, Any]) -> dict[str, Any]:
    """A door action. A connection door names its connection in `door`, and a link door names its link in `link`,
    with `link:` in its id, so a link and a connection with one id do not share an action id."""
    if "link" in command:
        key = command["link"]
        return {"id": f"door:link:{key}:{action}", "label": label, "link": key, "command": {**command, "action": action}}
    key = command["connection"]
    return {"id": f"door:{key}:{action}", "label": label, "door": key, "command": {**command, "action": action}}


def carrier_key(carrier: dict[str, Any]) -> dict[str, Any]:
    """`{"link": id}` for a link, which has an `area`, else `{"connection": id}` for a connection, which has `a` and `b`."""
    return {"link": carrier["id"]} if "area" in carrier else {"connection": carrier["id"]}
