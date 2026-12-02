"""The map helpers: the only code that reads or writes the maps and the party token in the engine state.

The save format (ADR 0006). `state["maps"]` holds every map by id, and `state["active_map"]` names
the map that the party is on. Positions are in map units. A map is:

    {
      "name": str,
      "source": {"kind": "generator" | "module" | "referee", "plugin"?: str},
      "fog": "hidden" | "known",
      "facts": {key: value},
      "record": the name of the vault record of the map | None,
      "stocker": the plugin that stocks the map during play | None,
      "plugins": {plugin name: plugin-only data},
      "grid": {"type": "square" | "none", "size": units per grid space, "distance": float, "units": str, "snap": bool},
      "background": {"kind": "none"},
      "size"?: [width, height], the map bounds in map units,
      "ground"?: terrain tag,
      "areas": {area id: area},
      "connections": [{"id", "a", "b", "label"?, "door"?}],
      "links": [{"id", "area", "label", "target": {"map", "area"} | None, "at"?: [x, y], "door"?}],
      "tokens": [{"id", "kind": "party" | "monster" | "npc", "ref", "area", "x", "y", "label"?}],
    }

A monster token stands for one group and always has a `label` ("3 goblins"); its `ref` is a bestiary
key. The `ref` of an NPC token is the name of its vault record. The keys `art` and `conditions` are reserved.

An area is `{"name", "fog": "hidden" | "known" | "explored", "shape"?, "terrain"?, "features"?, ...}`,
where `shape` is a list of `{"rect": [x, y, w, h]}` and `{"poly": [[x, y], ...]}`, and a feature is
`{"label", "at": [x, y], "kind"?}`. The visible area, the one with the party token, is not stored.

A link is a one-way way out of its `area` to the area `target.area` of the map `target.map`. Its `id` is
unique inside its map. A link with `target` None leads to no map yet. `doors.py` describes a `door`.
"""
import copy
from typing import Any

from .doors import find, player_door, secret_unfound
from .mapgeometry import gap, in_shape, inner_point, touches, toward
from .registry import Event

__all__ = [
    "DEFAULT_GRID", "PARTY_TOKEN", "TOKEN_KINDS",
    "active_map", "active_map_id", "add_area", "add_map", "add_token", "area", "area_bounds", "area_links", "areas",
    "connect", "exits", "explore_area", "find_map", "find_token", "fog", "has_map", "known_exits", "known_links", "maps",
    "move_party", "move_token", "party_area", "party_token", "place_party", "player_gap", "player_maps", "plugin_data",
    "reached_areas", "remove_token", "search_doors", "set_fog", "set_party_point", "stocker", "tokens_in", "visible_area",
]

DEFAULT_GRID = {"type": "square", "size": 10, "distance": 10, "units": "ft", "snap": True}
PARTY_TOKEN = "party"
"""The id and the `ref` of the one token of the whole party."""
TOKEN_KINDS = ("party", "monster", "npc")


def add_map(state: dict[str, Any], map_id: str, map_data: dict[str, Any]) -> None:
    """Store a copy of `map_data` as map `map_id`, with the defaults of the save format for each missing field.

    A map and an area with no `fog` start hidden. An area that starts explored makes its scenery known, as `set_fog`
    does. It does not change the active map.
    """
    data = copy.deepcopy(map_data)
    stored = {
        "name": data.get("name", map_id),
        "source": data.get("source", {"kind": "referee"}),
        "fog": data.get("fog", "hidden"),
        "facts": data.get("facts", {}),
        "record": data.get("record"),
        "stocker": data.get("stocker"),
        "plugins": data.get("plugins", {}),
        "grid": {**DEFAULT_GRID, **data.get("grid", {})},
        "background": data.get("background", {"kind": "none"}),
        **({"size": data["size"]} if "size" in data else {}),
        **({"ground": data["ground"]} if "ground" in data else {}),
        "areas": {area_id: {**a, "fog": a.get("fog", "hidden")} for area_id, a in data.get("areas", {}).items()},
        "connections": data.get("connections", []),
        "links": data.get("links", []),
        "tokens": data.get("tokens", []),
    }
    state.setdefault("maps", {})[map_id] = stored
    state.setdefault("active_map", None)
    reached = reached_areas(state, map_id)
    for area_id, an_area in stored["areas"].items():
        if an_area["fog"] == "explored":
            _reveal_scenery(stored, area_id, reached)


def place_party(state: dict[str, Any], map_id: str, area_id: str) -> tuple[bool, list[Event]]:
    """Make `map_id` the active map and known, and put the party token in `area_id`, which becomes explored.

    The party token leaves the map it was on. Return what `explore_area` returns.
    """
    for other in state["maps"].values():
        other["tokens"] = [t for t in other["tokens"] if t["id"] != PARTY_TOKEN]
    state["active_map"] = map_id
    target = state["maps"][map_id]
    target["fog"] = "known"
    target["tokens"].append({"id": PARTY_TOKEN, "kind": "party", "ref": PARTY_TOKEN, "area": area_id, "x": None, "y": None})
    move_party(state, area_id)
    return explore_area(state, area_id)


def maps(state: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Every map by id, empty before the first map. Change a map only through the helpers here."""
    return state.get("maps", {})


def find_map(state: dict[str, Any], map_id: Any) -> dict[str, Any] | None:
    """The map `map_id`, or None when there is no such map."""
    return maps(state).get(map_id)


def active_map_id(state: dict[str, Any]) -> str | None:
    return state.get("active_map")


def active_map(state: dict[str, Any]) -> dict[str, Any]:
    return state["maps"][state["active_map"]]


def stocker(state: dict[str, Any], map_id: str | None = None) -> str | None:
    """The stocker of map `map_id`, or of the active map when it is None. None for no stocker or no such map."""
    map_id = map_id if map_id is not None else state.get("active_map")
    return state.get("maps", {}).get(map_id, {}).get("stocker")


def has_map(state: dict[str, Any]) -> bool:
    """True when the party stands on a map."""
    return state.get("active_map") is not None


def areas(state: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Every area of the active map by id. Change an area only through the helpers here."""
    return active_map(state)["areas"]


def area(state: dict[str, Any], area_id: str) -> dict[str, Any] | None:
    return areas(state).get(area_id)


def fog(state: dict[str, Any], area_id: str) -> str:
    """`hidden`, `known` or `explored`: what the player knows of `area_id` on the active map."""
    return areas(state)[area_id]["fog"]


def explore_area(state: dict[str, Any], area_id: str) -> tuple[bool, list[Event]]:
    """Set `area_id` of the active map explored. Return whether it was not explored before, and the `area_known` events
    of the scenery it makes known (`set_fog`)."""
    first = fog(state, area_id) != "explored"
    return first, set_fog(state, active_map_id(state), area_id, "explored")


def set_fog(state: dict[str, Any], map_id: str, area_id: str, value: str) -> list[Event]:
    """Set the fog of `area_id` on map `map_id`, and return one `area_known` event for each area it makes known.

    An area that becomes explored makes known each hidden area with no connection that touches it (ADR 0006).
    The event of an area on a hidden map is hidden, so the player gets no card.
    """
    a_map = state["maps"][map_id]
    before = a_map["areas"][area_id]["fog"]
    a_map["areas"][area_id]["fog"] = value
    if value != "explored" or before == "explored":
        return []
    revealed = _reveal_scenery(a_map, area_id, reached_areas(state, map_id))
    return [{"type": "area_known", "map": map_id, "area": k, "text": f"You can now see {a_map['areas'][k]['name']}.",
             **({"hidden": True} if a_map["fog"] == "hidden" else {})} for k in revealed]


def reached_areas(state: dict[str, Any], map_id: str) -> set[str]:
    """The areas of map `map_id` that a connection or a link reaches, so the party can stand in them.

    A link reaches its own area and its target area, which can be on another map.
    """
    a_map = state["maps"][map_id]
    reached = {end for c in a_map["connections"] for end in (c["a"], c["b"])}
    reached |= {link["area"] for link in a_map.get("links", [])}
    for other in state["maps"].values():
        reached |= {
            link["target"]["area"] for link in other.get("links", [])
            if link.get("target") and link["target"]["map"] == map_id
        }
    return reached


def _reveal_scenery(a_map: dict[str, Any], area_id: str, connected: set[str]) -> list[str]:
    shape = a_map["areas"][area_id].get("shape")
    revealed: list[str] = []
    if not shape:
        return revealed
    tolerance = a_map["grid"]["size"] / 4
    for other_id, other in a_map["areas"].items():
        if other_id in connected or other["fog"] != "hidden" or not other.get("shape"):
            continue
        if touches(shape, other["shape"], tolerance):
            other["fog"] = "known"
            revealed.append(other_id)
    return revealed


def party_token(state: dict[str, Any]) -> dict[str, Any]:
    return next(t for t in active_map(state)["tokens"] if t["id"] == PARTY_TOKEN)


def party_area(state: dict[str, Any]) -> str:
    """The id of the area that holds the party token."""
    return party_token(state)["area"]


def move_party(state: dict[str, Any], area_id: str) -> None:
    """Put the party token at the `inner_point` of `area_id` on the active map. It changes no fog; call `explore_area` for that."""
    token = party_token(state)
    token["area"] = area_id
    shape = areas(state)[area_id].get("shape")
    token["x"], token["y"] = inner_point(shape, active_map(state)["grid"]["size"]) if shape else (None, None)


def set_party_point(state: dict[str, Any], point: list[float]) -> None:
    """Put the party token at `point` in map units. It does not change the area of the token."""
    token = party_token(state)
    token["x"], token["y"] = point


def visible_area(state: dict[str, Any], map_id: str) -> str | None:
    """The area that holds the party token when `map_id` is the active map, else None."""
    return party_area(state) if has_map(state) and map_id == active_map_id(state) else None


def find_token(state: dict[str, Any], token_id: str) -> tuple[str, dict[str, Any]] | None:
    """The map id and the token with id `token_id`, on any map, or None."""
    for map_id, a_map in state.get("maps", {}).items():
        for token in a_map["tokens"]:
            if token["id"] == token_id:
                return map_id, token
    return None


def tokens_in(state: dict[str, Any], area_id: str) -> list[dict[str, Any]]:
    """Each monster and NPC token in `area_id` on the active map."""
    return [t for t in active_map(state)["tokens"] if t["area"] == area_id and t["kind"] != "party"]


def add_token(state: dict[str, Any], map_id: str, token: dict[str, Any]) -> dict[str, Any]:
    """Store a monster or NPC token on `map_id` with a new id and a free spot in its area, and return it.

    `token` holds `kind`, `ref`, `area`, and `label` for a monster.
    """
    a_map = state["maps"][map_id]
    taken = {t["id"] for m in state["maps"].values() for t in m["tokens"]}
    number = 1
    while f"{token['kind']}-{number}" in taken:
        number += 1
    stored = {**token, "id": f"{token['kind']}-{number}"}
    stored["x"], stored["y"] = _free_spot(a_map, token["area"], stored["id"])
    a_map["tokens"].append(stored)
    return stored


def move_token(state: dict[str, Any], token_id: str, area_id: str) -> None:
    """Put the token `token_id` on a free spot in `area_id` of its own map."""
    map_id, token = find_token(state, token_id)
    token["area"] = area_id
    token["x"], token["y"] = _free_spot(state["maps"][map_id], area_id, token_id)


def remove_token(state: dict[str, Any], token_id: str) -> None:
    for a_map in state.get("maps", {}).values():
        a_map["tokens"] = [t for t in a_map["tokens"] if t["id"] != token_id]


def _free_spot(a_map: dict[str, Any], area_id: str, token_id: str) -> tuple[float | None, float | None]:
    """A point inside the area, one grid space or more from the other tokens there and from its `inner_point`, where the
    party stands."""
    an_area = a_map["areas"][area_id]
    if not an_area.get("shape"):
        return None, None
    g = a_map["grid"]["size"]
    cx, cy = inner_point(an_area["shape"], g)
    others = [(t["x"], t["y"]) for t in a_map["tokens"]
              if t["area"] == area_id and t["id"] != token_id and t["x"] is not None]
    rings = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, 1), (1, -1), (-1, -1), (2, 0), (-2, 0), (0, 2), (0, -2)]
    for dx, dy in rings:
        p = (cx + dx * g, cy + dy * g)
        if in_shape(an_area["shape"], p) and all(abs(p[0] - x) + abs(p[1] - y) >= g for x, y in others):
            return p
    return cx, cy


def area_bounds(an_area: dict[str, Any]) -> tuple[float, float, float, float] | None:
    """The `(x, y, w, h)` box around every rectangle and polygon of the area shape, or None with no shape."""
    points: list[tuple[float, float]] = []
    for part in an_area.get("shape") or []:
        if "rect" in part:
            x, y, w, h = part["rect"]
            points += [(x, y), (x + w, y + h)]
        else:
            points += [(px, py) for px, py in part["poly"]]
    if not points:
        return None
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    return min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)


def exits(state: dict[str, Any], area_id: str) -> list[tuple[dict[str, Any], str]]:
    """Return each connection of the active map that touches `area_id`, with the area on its far side."""
    found = []
    for connection in active_map(state)["connections"]:
        if connection["a"] == area_id:
            found.append((connection, connection["b"]))
        elif connection["b"] == area_id:
            found.append((connection, connection["a"]))
    return found


def area_links(state: dict[str, Any], area_id: str) -> list[dict[str, Any]]:
    """Each link of the active map out of `area_id`."""
    return [link for link in active_map(state).get("links", []) if link["area"] == area_id]


def known_exits(state: dict[str, Any], area_id: str) -> list[tuple[dict[str, Any], str]]:
    """`exits` without the connections whose secret door is not found. The party steps only through these."""
    return [(c, far) for c, far in exits(state, area_id) if not secret_unfound(c.get("door"))]


def known_links(state: dict[str, Any], area_id: str) -> list[dict[str, Any]]:
    """`area_links` without the links whose secret door is not found. The party takes only these."""
    return [link for link in area_links(state, area_id) if not secret_unfound(link.get("door"))]


def search_doors(state: dict[str, Any]) -> list[Event]:
    """Find each hidden secret door and hidden trap on the connections and links out of the party area, for a
    ruleset search.

    It returns one event for each find, and none with no active map.
    """
    if not has_map(state):
        return []
    here = party_area(state)
    carriers = [c for c, _ in exits(state, here)] + area_links(state, here)
    return [e for carrier in carriers for e in find(carrier, active_map_id(state))]


def add_area(state: dict[str, Any], area_id: str, new_area: dict[str, Any]) -> None:
    """Add `new_area` to the active map. With no `fog` it is hidden."""
    areas(state)[area_id] = {**new_area, "fog": new_area.get("fog", "hidden")}


def connect(state: dict[str, Any], connection: dict[str, Any]) -> None:
    """Add `connection`, a dict with `id`, `a`, `b` and an optional `label`, to the active map."""
    active_map(state)["connections"].append(connection)


def plugin_data(state: dict[str, Any], plugin: str) -> dict[str, Any]:
    """The data that only `plugin` reads, on the active map. The player never sees it."""
    return active_map(state)["plugins"].setdefault(plugin, {})


def _player_link(link: dict[str, Any], every: dict[str, dict[str, Any]]) -> dict[str, Any]:
    shown = {k: v for k, v in link.items() if k != "target"}
    if "door" in link:
        shown["door"] = player_door(link["door"])
    target = link.get("target")
    target_map = every.get(target["map"]) if target else None
    if target_map is None or target_map["fog"] == "hidden":
        return shown
    known_area = target_map["areas"].get(target["area"], {}).get("fog", "hidden") != "hidden"
    return {**shown, "target": dict(target) if known_area else {"map": target["map"]}}


def player_maps(state: dict[str, Any]) -> None:
    """Remove from `state` what the player may not see of the maps (ADR 0006).

    It drops hidden maps, hidden areas, the description of each area that is not explored, plugin-only
    data, each monster and NPC token outside the visible area, and each connection whose secret door is
    not found. It keeps any other connection when one of its areas is explored, even when its other area
    is hidden, and shows its door as `doors.player_door`. Each kept connection between two areas with shapes gets a `gap` (see
    `mapgeometry.gap`); its end at a hidden area stops one grid space from the shown end, so the browser
    learns nothing of the hidden shape. It keeps a link in an area that is not hidden, unless its secret
    door is not found, with its target only when the target map is not hidden, and the target area only
    when it is not hidden. It changes `state` in place, so pass a copy.
    """
    every = state.get("maps", {})
    shown = {}
    for map_id, a_map in every.items():
        if a_map["fog"] == "hidden":
            continue
        visible = visible_area(state, map_id)
        a_map["tokens"] = [t for t in a_map["tokens"] if t["kind"] == "party" or t["area"] == visible]
        explored = {k for k, a in a_map["areas"].items() if a["fog"] == "explored"}
        a_map.pop("plugins", None)
        a_map["connections"] = [
            _with_gap(c, a_map) for c in a_map["connections"]
            if (c["a"] in explored or c["b"] in explored) and not secret_unfound(c.get("door"))
        ]
        a_map["areas"] = {k: _player_area(a) for k, a in a_map["areas"].items() if a["fog"] != "hidden"}
        a_map["links"] = [
            _player_link(link, every) for link in a_map.get("links", [])
            if link["area"] in a_map["areas"] and not secret_unfound(link.get("door"))
        ]
        shown[map_id] = a_map
    if "maps" in state:
        state["maps"] = shown


def _player_area(an_area: dict[str, Any]) -> dict[str, Any]:
    if an_area["fog"] == "explored":
        return an_area
    return {k: v for k, v in an_area.items() if k != "description"}


def _with_gap(connection: dict[str, Any], a_map: dict[str, Any]) -> dict[str, Any]:
    """`connection` with its `gap`, measured on the full map before its hidden areas are dropped, and its player door."""
    if "door" in connection:
        connection = {**connection, "door": player_door(connection["door"])}
    found = player_gap(a_map, connection)
    return {**connection, "gap": found} if found else connection


def player_gap(a_map: dict[str, Any], connection: dict[str, Any]) -> dict[str, Any] | None:
    """The `gap` of `connection` as the player view shows it, or None when one of its areas has no shape.

    Its end at a hidden area stops one grid space from the other end.
    """
    shape_a = a_map["areas"].get(connection["a"], {}).get("shape")
    shape_b = a_map["areas"].get(connection["b"], {}).get("shape")
    if not shape_a or not shape_b:
        return None
    found = gap(shape_a, shape_b, a_map["grid"]["size"])
    if a_map["areas"][connection["a"]]["fog"] == "hidden":
        found["a"] = toward(found["b"], found["a"], a_map["grid"]["size"])
    if a_map["areas"][connection["b"]]["fog"] == "hidden":
        found["b"] = toward(found["a"], found["b"], a_map["grid"]["size"])
    return found
