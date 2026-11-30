"""The map commands of the Referee: `make_map` stores a new hidden map, and `place_party` puts the party on a map with no link.

A `make_map` command with source `referee` is:

    {"type": "make_map", "source": "referee", "map": map id, "name", "reason", "size": [width, height],
     "facts"?, "grid"?, "ground"?, "areas": [area], "connections": [{"id", "a", "b", "label"?}],
     "links"?: [{"id", "area", "label", "target"?: {"map", "area"}, "at"?: [x, y]}], "stocker"?: str | None}

where an area is `{"id", "name", "fog"?, "shape"?, "terrain"?, "features"?, "description"?}`. Source `generator`
runs a registered `make` procedure; `generators.py` describes its command. The engine checks only the
structure (ADR 0006) and lays out each area that has no shape.
"""
from collections.abc import Collection, Mapping
from typing import Any

from . import mapstate
from .doors import door_problems
from .errors import IllegalActionError, StockerError
from .generators import generator_map
from .mapgeometry import LayoutError, box, lay_out
from .registry import CommandContext, Event, MakeProcedure

__all__ = [
    "AREA_KEYS", "FOGS", "GRID_TYPES", "PLACE_OUTCOMES", "area_problems", "check_map", "check_stocker", "connection_problems", "link_problems",
    "make_map", "place_party", "referee_map", "store_map",
]

FOGS = ("hidden", "known", "explored")
GRID_TYPES = ("square", "none")
AREA_KEYS = ("name", "fog", "shape", "terrain", "features", "description")
PLACE_OUTCOMES = [{"id": "placed", "label": "Party placed", "tone": "mixed"}]
"""The one outcome of a `place_party` card, which the engine registers."""


def make_map(
    state: dict[str, Any],
    command: dict[str, Any],
    makers: Mapping[tuple[str, str], MakeProcedure] | None = None,
    ctx: CommandContext | None = None,
    stockers: Collection[str] = (),
) -> list[Event]:
    """Store the map of a `make_map` command, from source `referee` or from a `make` procedure in `makers`.

    `stockers` names each registered stocker. Raises `StockerError` for a map that names any other.

    The `map_made` event names the entrance area of a generator map, and None for a map made by hand.
    """
    reason = _reason(command, "make_map")
    source = command.get("source")
    map_id = str(command.get("map") or "")
    entrance = None
    if source == "referee":
        map_data, problems = referee_map(command)
    elif source == "generator" and ctx is not None:
        map_data, entrance, problems = generator_map(command, makers or {}, ctx, stockers)
    else:
        raise IllegalActionError(f"make_map cannot make a map from source {source!r}; use source 'referee' or 'generator'")
    check_stocker(map_data["stocker"], stockers)
    laid_out = store_map(state, map_id, map_data, problems)
    name = map_data["name"]
    by = f" with {command['plugin']}/{command['procedure']}" if source == "generator" else ""
    return [{
        "type": "map_made",
        "map": map_id,
        "name": name,
        "source": source,
        "entrance": entrance,
        "laid_out": laid_out,
        "reason": reason,
        "hidden": True,
        "text": f"The Referee made the hidden map {name} ({map_id}){by}. Reason: {reason}",
    }]


def referee_map(command: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """The save-format map of a `make_map` command, and each repeated or missing area id."""
    problems = []
    areas: dict[str, dict[str, Any]] = {}
    for number, raw in enumerate(command.get("areas") or [], start=1):
        area_id = str(raw.get("id") or "") if isinstance(raw, dict) else ""
        if not area_id:
            problems.append(f"area {number} has no id")
        elif area_id in areas:
            problems.append(f"area id '{area_id}' is used twice; give each area its own id")
        else:
            areas[area_id] = {key: raw[key] for key in AREA_KEYS if key in raw}
    map_data = {
        "name": str(command.get("name") or ""),
        "source": {"kind": "referee"},
        "facts": dict(command.get("facts") or {}),
        "grid": {**mapstate.DEFAULT_GRID, **(command.get("grid") or {})},
        "size": command.get("size"),
        **({"ground": command["ground"]} if command.get("ground") else {}),
        "areas": areas,
        "connections": [
            {key: c[key] for key in ("id", "a", "b", "label", "door") if key in c}
            for c in command.get("connections") or [] if isinstance(c, dict)
        ],
        "links": [
            {**{key: k[key] for key in ("id", "area", "label", "at", "door") if key in k}, "target": k.get("target")}
            for k in command.get("links") or [] if isinstance(k, dict)
        ],
        "stocker": command.get("stocker"),
    }
    return map_data, problems


def check_stocker(name: Any, stockers: Collection[str]) -> None:
    """Raise `StockerError` unless `name` is None or a registered stocker in `stockers`."""
    if name is not None and name not in stockers:
        raise StockerError(
            f"{name!r} is not a registered stocker (stockers: {', '.join(stockers) or 'none'}); name one, or null for none"
        )


def check_map(state: dict[str, Any], map_id: str, map_data: dict[str, Any]) -> list[str]:
    """Each structure problem of a save-format map, in words the Referee can act on. Empty when it is sound.

    It checks unique ids, connections and links that name real areas, door states, and shapes inside the
    map bounds. A link target names an area of a stored map or of `map_data` itself.
    """
    problems = []
    if not map_id:
        problems.append("the map needs an id")
    elif map_id in state.get("maps", {}):
        problems.append(f"map id '{map_id}' is taken; pick another id")
    if not map_data.get("name"):
        problems.append("the map needs a name")
    grid = map_data.get("grid") or {}
    if grid.get("type") not in GRID_TYPES:
        problems.append(f"grid type must be one of {', '.join(GRID_TYPES)}, got {grid.get('type')!r}")
    if not _positive(grid.get("size")):
        problems.append("grid size must be a positive number of map units per grid space")
    size = map_data.get("size")
    if not (isinstance(size, (list, tuple)) and len(size) == 2 and all(_positive(n) for n in size)):
        problems.append("the map needs a size: [width, height] in map units, both positive")
        size = None
    areas = map_data.get("areas") or {}
    if not areas:
        problems.append("the map needs at least one area")
    for area_id, an_area in areas.items():
        problems += area_problems(area_id, an_area, size)
    return problems + connection_problems(map_data) + link_problems(state, map_id, map_data)


def connection_problems(map_data: dict[str, Any]) -> list[str]:
    """Each problem of the connections of `map_data`: a missing or repeated id, an area it does not have, a bad door."""
    problems = []
    areas = map_data.get("areas") or {}
    seen: set[str] = set()
    for connection in map_data.get("connections") or []:
        connection_id = str(connection.get("id") or "")
        if not connection_id:
            problems.append(f"a connection between {connection.get('a')!r} and {connection.get('b')!r} has no id")
        elif connection_id in seen:
            problems.append(f"connection id '{connection_id}' is used twice; give each connection its own id")
        seen.add(connection_id)
        for end in ("a", "b"):
            if connection.get(end) not in areas:
                problems.append(f"connection '{connection_id}' names area {connection.get(end)!r}, which the map does not have")
        if "door" in connection:
            problems += door_problems(f"connection '{connection_id}'", connection["door"])
        if connection.get("a") == connection.get("b") and connection.get("a") in areas:
            problems.append(f"connection '{connection_id}' joins area '{connection['a']}' to itself")
    return problems


def link_problems(state: dict[str, Any], map_id: str, map_data: dict[str, Any]) -> list[str]:
    """Each problem of the links of `map_data`, the map `map_id`. A target names an area of a stored map or of `map_data`."""
    problems = []
    areas = map_data.get("areas") or {}
    seen: set[str] = set()
    for link in map_data.get("links") or []:
        link_id = str(link.get("id") or "")
        if not link_id:
            problems.append(f"a link in area {link.get('area')!r} has no id")
        elif link_id in seen:
            problems.append(f"link id '{link_id}' is used twice; give each link its own id")
        seen.add(link_id)
        if not link.get("label"):
            problems.append(f"link '{link_id}' needs a label, for example \"stairs down\"")
        if "at" in link and not _number_pair(link["at"]):
            problems.append(f"link '{link_id}' has an `at` point {link['at']!r}; use [x, y] in map units")
        if "door" in link:
            problems += door_problems(f"link '{link_id}'", link["door"])
        if link.get("area") not in areas:
            problems.append(f"link '{link_id}' is in area {link.get('area')!r}, which the map does not have")
        target = link.get("target")
        if target is None:
            continue
        if not isinstance(target, dict):
            problems.append(f"link '{link_id}' needs a target {{map, area}} or null, got {target!r}")
            continue
        target_areas = areas if target.get("map") == map_id else state.get("maps", {}).get(target.get("map"), {}).get("areas")
        if target_areas is None:
            problems.append(f"link '{link_id}' leads to map {target.get('map')!r}, which does not exist")
        elif target.get("area") not in target_areas:
            problems.append(f"link '{link_id}' leads to area {target.get('area')!r}, which map {target.get('map')!r} does not have")
    return problems


def store_map(
    state: dict[str, Any], map_id: str, map_data: dict[str, Any], problems: list[str] | None = None
) -> list[str]:
    """Check `map_data`, lay out each area with no shape, and store it as hidden map `map_id`.

    Raises `IllegalActionError` that lists every problem, `problems` first, and stores nothing.
    Returns the ids of the areas that the engine laid out.
    """
    found = [*(problems or []), *check_map(state, map_id, map_data)]
    if found:
        raise IllegalActionError(f"the map {map_id or map_data.get('name')!r} was not made: " + "; ".join(found))
    areas = map_data["areas"]
    free = [area_id for area_id, a in areas.items() if not a.get("shape")]
    if free:
        fixed = {area_id: a["shape"] for area_id, a in areas.items() if a.get("shape")}
        links = [(c["a"], c["b"]) for c in map_data["connections"]]
        try:
            shapes = lay_out(tuple(map_data["size"]), fixed, free, links)
        except LayoutError as exc:
            raise IllegalActionError(
                f"the map {map_id!r} was not made: {exc}; give those areas shapes or make the map bigger"
            ) from exc
        map_data = {**map_data, "areas": {k: {**a, "shape": shapes[k]} if k in shapes else a for k, a in areas.items()}}
    mapstate.add_map(state, map_id, {**map_data, "fog": "hidden"})
    return free


def place_party(state: dict[str, Any], command: dict[str, Any]) -> list[Event]:
    reason = _reason(command, "place_party")
    if state.get("combat"):
        raise IllegalActionError("the party cannot be placed during combat; end the combat first")
    map_id = command.get("map")
    known = mapstate.maps(state) if state.get("maps") else {}
    if map_id not in known:
        raise IllegalActionError(f"no map {map_id!r} (maps: {', '.join(known) or 'none'})")
    target = known[map_id]
    area_id = command.get("area")
    if area_id not in target["areas"]:
        raise IllegalActionError(f"map '{map_id}' has no area {area_id!r} (areas: {', '.join(target['areas'])})")
    if area_id not in mapstate.reached_areas(state, map_id):
        raise IllegalActionError(
            f"area '{area_id}' has no connection or link, so the party cannot stand there; "
            "pick an area that a connection or a link reaches"
        )
    _, scenery = mapstate.place_party(state, map_id, area_id)
    did = f"The party is at {target['areas'][area_id]['name']}, on {target['name']}"
    return [{"type": "mechanics", "procedure": "place_party", "outcome": "placed", "dice": "", "rolls": [], "total": None,
             "reason": reason, "map": map_id, "area": area_id,
             "text": f"{did}. Reason: {reason}"}, *scenery]


def _reason(command: dict[str, Any], tool: str) -> str:
    reason = str(command.get("reason") or "").strip()
    if not reason:
        raise IllegalActionError(f"{tool} needs a reason")
    return reason


def _positive(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0


def _number_pair(value: Any) -> bool:
    return (isinstance(value, (list, tuple)) and len(value) == 2
            and all(isinstance(n, (int, float)) and not isinstance(n, bool) for n in value))


def area_problems(area_id: str, an_area: dict[str, Any], size: Any) -> list[str]:
    """Each problem of the area `area_id`: no name, a bad fog, a bad shape or feature, a shape outside `size` when it is given."""
    problems = []
    if not an_area.get("name"):
        problems.append(f"area '{area_id}' needs a name")
    if an_area.get("fog", "hidden") not in FOGS:
        problems.append(f"area '{area_id}' fog must be one of {', '.join(FOGS)}, got {an_area.get('fog')!r}")
    shape = an_area.get("shape") or []
    bad = [part for part in shape if not _part_ok(part)]
    if bad:
        problems.append(
            f"area '{area_id}' has a bad shape part {bad[0]!r}; use {{\"rect\": [x, y, w, h]}} with w and h above 0, "
            "or {\"poly\": [[x, y], ...]} with at least 3 points"
        )
    elif shape and size:
        x0, y0, x1, y1 = box(shape)
        if x0 < 0 or y0 < 0 or x1 > size[0] or y1 > size[1]:
            problems.append(
                f"area '{area_id}' reaches ({x0:g}, {y0:g}) to ({x1:g}, {y1:g}), outside the map bounds "
                f"{size[0]:g} x {size[1]:g}; move it inside or make the map bigger"
            )
    for feature in an_area.get("features") or []:
        if not (isinstance(feature, dict) and feature.get("label") and _number_pair(feature.get("at"))):
            problems.append(f"area '{area_id}' has a feature {feature!r} that needs a label and an `at` point [x, y]")
    return problems


def _part_ok(part: Any) -> bool:
    if not isinstance(part, dict):
        return False
    if "rect" in part:
        rect = part["rect"]
        return (isinstance(rect, (list, tuple)) and len(rect) == 4 and _number_pair(rect[:2])
                and _positive(rect[2]) and _positive(rect[3]))
    if "poly" in part:
        poly = part["poly"]
        return isinstance(poly, (list, tuple)) and len(poly) >= 3 and all(_number_pair(p) for p in poly)
    return False
