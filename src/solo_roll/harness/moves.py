"""The engine step of the party token: one move along a connection from the area of the party (ADR 0005)."""
from collections.abc import Sequence
from typing import Any

from .doors import DoorRules, shown_state
from .errors import CombatMoveError, MoveBlockedError, NoConnectionError
from .mapstate import active_map_id, area, exits, explore_area, fog, has_map, move_party, party_area, tokens_in
from .registry import Action, Event, MoveBlock, wake

__all__ = ["move_actions", "moved_event", "route_card", "step"]

NO_DOOR_RULES = DoorRules()
"""The door rules of a ruleset with no door procedure, and no dice."""


def step(
    state: dict[str, Any], to: Any, blocks: Sequence[MoveBlock] = (), doors: DoorRules = NO_DOOR_RULES
) -> list[Event]:
    """Move the party token along the connection from its area to `to`, and return the events of the step.

    It refuses the step during combat, with no active map, with no connection, and when one of `blocks`
    gives a reason. A door on the connection goes first (`DoorRules.cross`); when it holds, the party
    stays and only the door events return. A step into an area that is not explored explores it and
    emits `area_revealed`. A step into an area that is not explored or that holds a monster or NPC token
    emits one wake before `moved`.
    """
    if state.get("combat"):
        raise CombatMoveError("the party cannot move during combat")
    if not has_map(state):
        raise NoConnectionError("the party is on no map")
    here = party_area(state)
    connection = next((c for c, far in exits(state, here) if far == to), None)
    if connection is None:
        raise NoConnectionError(f"no connection from '{here}' to '{to}'")
    moved = moved_event(state, here, to, connection["id"])
    for block in blocks:
        reason = block(state, dict(moved))
        if reason:
            raise MoveBlockedError(reason)
    passed, events = doors.cross(state, connection, dict(moved))
    if not passed:
        return events
    move_party(state, to)
    destination = area(state, to)
    reasons = []
    if explore_area(state, to):
        events.append({"type": "area_revealed", "area": to, "text": f"New area: {destination['name']}."})
        reasons.append("an area it has not explored")
    present = [t.get("label") or t["ref"] for t in tokens_in(state, to)]
    if present:
        reasons.append(f"where it meets {', '.join(present)}")
    if reasons:
        events.append(wake(f"the party enters {destination['name']}, {', '.join(reasons)}"))
    events.append(moved)
    return events


def moved_event(state: dict[str, Any], here: str, to: str, connection: str) -> Event:
    """The `moved` event of one step from `here` to `to` through `connection` on the active map."""
    return {
        "type": "moved",
        "map": active_map_id(state),
        "from": here,
        "to": to,
        "connection": connection,
        "text": f"The party moves from {area(state, here)['name']} to {area(state, to)['name']}.",
    }


def route_card(state: dict[str, Any], walked: list[str], to: str, stop: str | None) -> Event:
    """The one move card of a route: the areas that the party walked through, in order, and where and why it stopped."""
    names = [area(state, a)["name"] for a in walked]
    between = f" by way of {', '.join(names[1:-1])}." if len(names) > 2 else "."
    card: Event = {"type": "route", "map": active_map_id(state), "areas": list(walked), "to": to}
    if stop is None:
        card["text"] = f"The party goes from {names[0]} to {names[-1]}{between}"
    else:
        card["text"] = (f"The party sets out from {names[0]} for {area(state, to)['name']}{between}"
                        f" The route stops in {names[-1]}: {stop}.")
        card["stopped"] = {"area": walked[-1], "reason": stop}
    return card


def move_actions(state: dict[str, Any], doors: DoorRules = NO_DOOR_RULES) -> list[Action]:
    """One available action for each connection out of the party area, also one into a hidden area, and the door actions.

    A door that the party knows is locked offers no move. Each action of a door names its connection in `door`.
    """
    if not has_map(state):
        return []
    actions = []
    for connection, far in exits(state, party_area(state)):
        shown = shown_state(connection.get("door"))
        on_door = {"door": connection["id"]} if shown else {}
        if shown != "locked":
            if shown == "closed":
                label = f"Open the {connection.get('label') or 'door'}"
            elif fog(state, far) == "hidden":
                label = f"Take the {connection.get('label', 'unexplored exit')}"
            else:
                label = f"Go to {area(state, far)['name']}"
            actions.append({"id": f"move:{far}", "label": label, **on_door, "command": {"type": "move", "to": far}})
        actions.extend(doors.actions(connection, {"type": "door", "connection": connection["id"]}))
    return actions
