"""The drop of the party token on the active map: the area under the drop point, the token position, and the route.

A route (ADR 0005) runs from the area of the party through explored areas, along connections with no door or
an open door. Only its last area can be known and not explored. A link is not a connection, so no route takes one.
"""
import math
from collections import deque
from collections.abc import Callable, Sequence
from typing import Any

from .doors import open_way, secret_unfound, shown_state
from .errors import DropError, NoRouteError
from .mapgeometry import in_shape, point_segment_distance
from .mapstate import active_map, area, areas, exits, fog, known_exits, party_area, player_gap

__all__ = ["NOTHING_THERE", "Leg", "drop_area", "drop_point", "gap_exit", "route", "routes"]

NOTHING_THERE = "the party knows of no area there"
"""The refusal of a drop on rock and of a drop on a hidden area: the same words, so a refusal never tells of a hidden area."""

Leg = tuple[dict[str, Any], str]
"""One step of a route: the connection, and the area on its far side."""


def drop_area(state: dict[str, Any], point: Sequence[float]) -> str:
    """The id of the known or explored area under `point` on the active map. Raises `DropError` on rock or a hidden area."""
    for area_id, an_area in areas(state).items():
        if an_area.get("shape") and an_area["fog"] != "hidden" and in_shape(an_area["shape"], tuple(point)):
            return area_id
    raise DropError(NOTHING_THERE)


def gap_exit(state: dict[str, Any], point: Sequence[float]) -> Leg | None:
    """The known exit out of the party area whose gap, as the player view shows it, lies within one grid space of
    `point`, or None. The nearest gap wins.

    It lets a drop on a passage or a doorway toward an area the party has not seen take that exit.
    """
    a_map = active_map(state)
    near: list[tuple[float, Leg]] = []
    for connection, far in known_exits(state, party_area(state)):
        shown = player_gap(a_map, connection)
        if shown:
            near.append((point_segment_distance(point, shown["a"], shown["b"]), (connection, far)))
    reach = [(d, leg) for d, leg in near if d <= a_map["grid"]["size"]]
    return min(reach, key=lambda found: found[0])[1] if reach else None


def drop_point(state: dict[str, Any], area_id: str, point: Sequence[float], snap: bool | None = None) -> list[float]:
    """Where a token dropped at `point` in `area_id` stands: the centre of the grid space under `point` when the map
    has a square grid that snaps and that centre lies in the area, else `point` itself.

    `snap` is the player's choice for this map; None uses `snap` of the map grid.
    """
    if snap is not None and not isinstance(snap, bool):
        raise DropError(f"snap must be true or false, got {snap!r}")
    grid = active_map(state)["grid"]
    x, y = float(point[0]), float(point[1])
    if grid["type"] != "square" or not (grid.get("snap", True) if snap is None else snap):
        return [x, y]
    size = grid["size"]
    snapped = ((math.floor(x / size) + 0.5) * size, (math.floor(y / size) + 0.5) * size)
    return list(snapped) if in_shape(area(state, area_id)["shape"], snapped) else [x, y]


def route(state: dict[str, Any], to: str) -> list[Leg]:
    """The legs from the area of the party to `to`.

    A connected area is one leg, whatever its door: the step runs the door rules. Of two connections to it, an
    open way goes before a door. Any other area gets the
    shortest route through explored areas over open ways. Raises `NoRouteError`, which names the first door on
    the shortest way that the closed and locked doors would open, or says that no way leads there.
    """
    here = party_area(state)
    direct = [c for c, far in exits(state, here) if far == to and not secret_unfound(c.get("door"))]
    if direct:
        return [(next((c for c in direct if open_way(c.get("door"))), direct[0]), to)]
    found = _shortest(state, here, to, lambda c: open_way(c.get("door")))
    if found:
        return found
    name = area(state, to)["name"]
    shut = _shortest(state, here, to, lambda c: not secret_unfound(c.get("door")))
    if not shut:
        raise NoRouteError(f"no route through explored areas leads to {name}")
    connection = next(c for c, _ in shut if not open_way(c.get("door")))
    door = connection["door"]
    raise NoRouteError(f"no open route leads to {name}: the {connection.get('label') or 'door'} is {shown_state(door)}")


def routes(state: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """For each known or explored area of the active map other than the party area, what a drop there would run:
    `{"areas": [area ids from the party area], "connections": [connection ids]}`, or `{"refused": reason}`."""
    here = party_area(state)
    out: dict[str, dict[str, Any]] = {}
    for area_id, an_area in areas(state).items():
        if area_id == here or an_area["fog"] == "hidden":
            continue
        try:
            legs = route(state, area_id)
        except NoRouteError as exc:
            out[area_id] = {"refused": str(exc)}
            continue
        out[area_id] = {"areas": [here, *(far for _, far in legs)], "connections": [c["id"] for c, _ in legs]}
    return out


def _shortest(state: dict[str, Any], here: str, to: str, passes: Callable[[dict[str, Any]], bool]) -> list[Leg]:
    """The fewest legs from `here` to `to` over connections that `passes`, through explored areas only, or []."""
    came: dict[str, Leg | None] = {here: None}
    queue = deque([here])
    while queue:
        at = queue.popleft()
        if at == to:
            legs: list[Leg] = []
            while came[at] is not None:
                connection, _ = came[at]
                legs.append((connection, at))
                at = connection["a"] if connection["b"] == at else connection["b"]
            return legs[::-1]
        if at != here and fog(state, at) != "explored":
            continue
        for connection, far in exits(state, at):
            if far not in came and fog(state, far) != "hidden" and passes(connection):
                came[far] = (connection, at)
                queue.append(far)
    return []
