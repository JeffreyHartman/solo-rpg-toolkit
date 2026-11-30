"""The engine step of the party token: one move along a connection from the area of the party (ADR 0005)."""
from collections.abc import Sequence
from typing import Any

from .errors import CombatMoveError, MoveBlockedError, NoConnectionError
from .mapstate import active_map_id, area, exits, explore_area, fog, has_map, move_party, party_area, tokens_in
from .registry import Action, Event, MoveBlock, wake

__all__ = ["move_actions", "moved_event", "step"]


def step(state: dict[str, Any], to: Any, blocks: Sequence[MoveBlock] = ()) -> list[Event]:
    """Move the party token along the connection from its area to `to`, and return the events of the step.

    It refuses the step during combat, with no active map, with no connection, and when one of `blocks`
    gives a reason. A step into an area that is not explored explores it and emits `area_revealed`. A step
    into an area that is not explored or that holds a monster or NPC token emits one wake before `moved`.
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
    move_party(state, to)
    destination = area(state, to)
    events: list[Event] = []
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


def move_actions(state: dict[str, Any]) -> list[Action]:
    """One available action for each connection out of the party area, also one into a hidden area."""
    if not has_map(state):
        return []
    actions = []
    for connection, far in exits(state, party_area(state)):
        if fog(state, far) == "hidden":
            label = f"Take the {connection.get('label', 'unexplored exit')}"
        else:
            label = f"Go to {area(state, far)['name']}"
        actions.append({"id": f"move:{far}", "label": label, "command": {"type": "move", "to": far}})
    return actions
