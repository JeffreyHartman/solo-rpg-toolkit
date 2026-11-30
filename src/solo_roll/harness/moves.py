"""The engine step of the party token: one move along a connection, or through a link, from the area of the party (ADR 0005)."""
from collections.abc import Sequence
from typing import Any

from .errors import CombatMoveError, MoveBlockedError, NoConnectionError
from .mapstate import (
    active_map_id, area, area_links, exits, explore_area, fog, has_map, maps, move_party, party_area, place_party,
)
from .registry import Action, Event, MoveBlock, wake

__all__ = ["link_moved_event", "move_actions", "moved_event", "step", "take_link"]


def step(state: dict[str, Any], to: Any, blocks: Sequence[MoveBlock] = ()) -> list[Event]:
    """Move the party token along the connection from its area to `to`, and return the events of the step.

    It refuses the step during combat, with no active map, with no connection, and when one of `blocks`
    gives a reason. A step into an area that is not explored explores it and emits `area_revealed` and a
    wake before `moved`.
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
    if explore_area(state, to):
        events.append({"type": "area_revealed", "area": to, "text": f"New area: {destination['name']}."})
        events.append(wake(f"the party enters {destination['name']}, an area it has not explored"))
    events.append(moved)
    return events


def take_link(state: dict[str, Any], link_id: Any, blocks: Sequence[MoveBlock] = ()) -> list[Event]:
    """Take the link `link_id` out of the party area, and return the events of the step.

    It refuses the link during combat, with no active map, with no such link, and when one of `blocks`
    gives a reason. A link with no target changes nothing and emits a wake, so that the Referee makes the
    map. Otherwise the target map becomes the active map and known, and the party token stands in the
    target area. An area that was not explored emits `area_revealed` and a wake before `moved`.
    """
    if state.get("combat"):
        raise CombatMoveError("the party cannot take a link during combat")
    if not has_map(state):
        raise NoConnectionError("the party is on no map")
    here = party_area(state)
    link = next((k for k in area_links(state, here) if k["id"] == link_id), None)
    if link is None:
        raise NoConnectionError(f"no link '{link_id}' in '{here}'")
    target = link.get("target")
    moved = link_moved_event(state, here, link)
    for block in blocks:
        reason = block(state, dict(moved))
        if reason:
            raise MoveBlockedError(reason)
    if target is None:
        return [wake(
            f"the party takes the {link['label']} in {area(state, here)['name']}, which leads to no map yet; "
            f"make the map and set the target of link '{link['id']}' on map '{active_map_id(state)}'"
        )]
    target_map = maps(state).get(target["map"])
    if target_map is None or target["area"] not in target_map["areas"]:
        raise NoConnectionError(f"link '{link['id']}' leads to {target['map']}/{target['area']}, which does not exist")
    events: list[Event] = []
    if place_party(state, target["map"], target["area"]):
        name = area(state, target["area"])["name"]
        events.append({"type": "area_revealed", "area": target["area"], "text": f"New area: {name}."})
        events.append(wake(f"the party enters {name}, an area it has not explored"))
    events.append(moved)
    return events


def link_moved_event(state: dict[str, Any], here: str, link: dict[str, Any]) -> Event:
    """The `moved` event of taking `link` out of `here` on the active map. Only a link with a target has one.

    `map` is the map the party arrives on, `from_map` the map it leaves, and `link` the link id.
    """
    target = link.get("target") or {"map": None, "area": None}
    to_map = maps(state).get(target["map"]) or {}
    to_name = to_map.get("areas", {}).get(target["area"], {}).get("name", target["area"])
    return {
        "type": "moved",
        "map": target["map"],
        "from_map": active_map_id(state),
        "from": here,
        "to": target["area"],
        "link": link["id"],
        "text": f"The party takes the {link['label']} from {area(state, here)['name']} to {to_name}"
                f"{', on ' + to_map['name'] if to_map else ''}.",
    }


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
    """One available action for each connection out of the party area, also one into a hidden area, and one for each link."""
    if not has_map(state):
        return []
    actions = []
    here = party_area(state)
    for connection, far in exits(state, here):
        if fog(state, far) == "hidden":
            label = f"Take the {connection.get('label', 'unexplored exit')}"
        else:
            label = f"Go to {area(state, far)['name']}"
        actions.append({"id": f"move:{far}", "label": label, "command": {"type": "move", "to": far}})
    for link in area_links(state, here):
        actions.append({"id": f"link:{link['id']}", "label": f"Take the {link['label']}",
                        "command": {"type": "move", "link": link["id"]}})
    return actions
