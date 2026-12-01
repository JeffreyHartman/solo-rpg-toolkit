"""The engine step of the party token: one move along a connection, or through a link, from the area of the party (ADR 0005)."""
from collections.abc import Sequence
from typing import Any

from .doors import DoorRules, shown_state
from .errors import CombatMoveError, MoveBlockedError, NoConnectionError
from .mapstate import (
    active_map_id, area, explore_area, fog, has_map, known_exits, known_links, maps, move_party, party_area,
    place_party, tokens_in,
)
from .registry import Action, Event, MoveBlock, wake

__all__ = ["link_moved_event", "move_actions", "moved_event", "route_card", "step", "take_link"]

NO_DOOR_RULES = DoorRules()
"""The door rules of a ruleset with no door procedure, and no dice."""


def step(
    state: dict[str, Any],
    to: Any,
    blocks: Sequence[MoveBlock] = (),
    doors: DoorRules = NO_DOOR_RULES,
    connection_id: Any = None,
) -> list[Event]:
    """Move the party token along the connection from its area to `to`, and return the events of the step.

    With `connection_id` the step takes only that connection; without it, the first connection to `to`. It refuses the step during combat, with no active map, with no connection, and when one of `blocks`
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
    connection = next(
        (c for c, far in known_exits(state, here) if far == to and connection_id in (None, c["id"])), None
    )
    if connection is None:
        via = f" '{connection_id}'" if connection_id is not None else ""
        raise NoConnectionError(f"no connection{via} from '{here}' to '{to}'")
    moved = moved_event(state, here, to, connection["id"])
    for block in blocks:
        reason = block(state, dict(moved))
        if reason:
            raise MoveBlockedError(reason)
    passed, events = doors.cross(state, connection, dict(moved))
    if not passed:
        return events
    move_party(state, to)
    return [*events, *_arrival(state, to, *explore_area(state, to)), moved]


def _arrival(state: dict[str, Any], to: str, first_entry: bool, scenery: list[Event]) -> list[Event]:
    """`area_revealed` on the first entry to `to` on the active map, the `area_known` events of `scenery`, and one wake
    for a first entry or a monster or NPC token there."""
    destination = area(state, to)
    events: list[Event] = []
    reasons = []
    if first_entry:
        events.append({"type": "area_revealed", "area": to, "text": f"New area: {destination['name']}."})
        reasons.append("an area it has not explored")
    events += scenery
    present = [t.get("label") or t["ref"] for t in tokens_in(state, to)]
    if present:
        reasons.append(f"where it meets {', '.join(present)}")
    if reasons:
        events.append(wake(f"the party enters {destination['name']}, {', '.join(reasons)}"))
    return events


def take_link(
    state: dict[str, Any], link_id: Any, blocks: Sequence[MoveBlock] = (), doors: DoorRules = NO_DOOR_RULES
) -> list[Event]:
    """Take the link `link_id` out of the party area, and return the events of the step.

    It refuses the link during combat, with no active map, with no such link, and when one of `blocks`
    gives a reason. A door on the link goes first (`DoorRules.cross`); when it holds, the party stays and only
    the door events return. A link with no target changes nothing else and emits a wake, so that the Referee makes the
    map. Otherwise the target map becomes the active map and known, and the party token stands in the
    target area. The arrival emits `area_revealed` and a wake as a step does, before `moved`.
    """
    if state.get("combat"):
        raise CombatMoveError("the party cannot take a link during combat")
    if not has_map(state):
        raise NoConnectionError("the party is on no map")
    here = party_area(state)
    link = next((k for k in known_links(state, here) if k["id"] == link_id), None)
    if link is None:
        raise NoConnectionError(f"no link '{link_id}' in '{here}'")
    target = link.get("target")
    moved = link_moved_event(state, here, link)
    for block in blocks:
        reason = block(state, dict(moved))
        if reason:
            raise MoveBlockedError(reason)
    passed, door_events = doors.cross(state, link, {**moved, "map": moved["from_map"]})
    if not passed:
        return door_events
    if target is None:
        return [*door_events, wake(
            f"the party takes the {link['label']} in {area(state, here)['name']}, which leads to no map yet; "
            f"make the map and set the target of link '{link['id']}' on map '{active_map_id(state)}'"
        )]
    target_map = maps(state).get(target["map"])
    if target_map is None or target["area"] not in target_map["areas"]:
        raise NoConnectionError(f"link '{link['id']}' leads to {target['map']}/{target['area']}, which does not exist")
    return [*door_events, *_arrival(state, target["area"], *place_party(state, target["map"], target["area"])), moved]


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
    """One available action for each connection and each link out of the party area, also one into a hidden area,
    and the door actions.

    A door that the party knows is locked offers no move. When two connections join the party area to the same
    area, each move action names its connection in its id and its command. Each action of a connection door names its connection
    in `door`, and each action of a link door names its link in `link`.
    """
    if not has_map(state):
        return []
    actions = []
    here = party_area(state)
    ways = known_exits(state, here)
    for connection, far in ways:
        shared = sum(f == far for _, f in ways) > 1
        shown = shown_state(connection.get("door"))
        on_door = {"door": connection["id"]} if shown else {}
        if shown != "locked":
            if shown == "closed":
                label = f"Open the {connection.get('label') or 'door'}"
            elif fog(state, far) == "hidden":
                label = f"Take the {connection.get('label', 'unexplored exit')}"
            else:
                label = f"Go to {area(state, far)['name']}"
            command = {"type": "move", "to": far, **({"connection": connection["id"]} if shared else {})}
            action_id = f"move:{far}:{connection['id']}" if shared else f"move:{far}"
            actions.append({"id": action_id, "label": label, **on_door, "command": command})
        actions.extend(doors.actions(connection, {"type": "door", "connection": connection["id"]}))
    for link in known_links(state, here):
        shown = shown_state(link.get("door"))
        if shown != "locked":
            verb = "Open" if shown == "closed" else "Take"
            on_door = {"link": link["id"]} if shown else {}
            actions.append({"id": f"link:{link['id']}", "label": f"{verb} the {link['label']}", **on_door,
                            "command": {"type": "move", "link": link["id"]}})
        actions.extend(doors.actions(link, {"type": "door", "link": link["id"]}))
    return actions
