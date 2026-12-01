"""The Referee command `set_map`: one change to a stored map or to one of its areas (issue #53, ADR 0006).

    {"type": "set_map", "map"?: map id, "change": change, "reason", ...}

`map` defaults to the active map. The changes and their fields:

    fog          "area"?, "fog": the fog of the area, or of the map with no `area`
    fact         "key", "value"
    record       "record": the name of the vault record of the map, or None
    add_area     "area": {"id", "name", "fog"?, "shape"?, "terrain"?, "features"?, "description"?},
                 "connections"?: [{"id", "a", "b", "label"?, "door"?}] that join the new area to the map
    add_link     "link": {"id", "area", "label", "target"?: {"map", "area"}, "at"?, "door"?}
    link_target  "link": link id, "target": {"map", "area"} or None
    remove_link  "link": link id
    door         "connection" or "link": its id, "door": the door fields to set, each None to clear, or None for no door
    stocker      "stocker": a registered stocker, or None

A card shows only what the player can see now: fog that becomes known on a known map, a new area that is not hidden
on a known map, and a door change in the visible area that changes the door the player sees. Every other change
returns a hidden event, so the player gets no card and the raw log keeps it.
"""
from collections.abc import Collection
from typing import Any

from . import mapstate
from .doors import door_problems, player_door, secret_unfound
from .errors import IllegalActionError
from .mapgeometry import LayoutError, lay_out
from .mapmake import AREA_KEYS, area_problems, check_stocker, connection_problems, link_problems
from .registry import Event

__all__ = ["CHANGES", "set_map"]

CHANGES = ("fog", "fact", "record", "add_area", "add_link", "link_target", "remove_link", "door", "stocker")
MAP_FOGS = ("hidden", "known")
AREA_FOGS = ("hidden", "known", "explored")


def set_map(state: dict[str, Any], command: dict[str, Any], stockers: Collection[str] = ()) -> list[Event]:
    """Apply one `set_map` change and return its `map_changed` event, then the `area_known` event of each area of
    scenery that an explored area makes known. `stockers` names each registered stocker."""
    change = command.get("change")
    if change not in CHANGES:
        raise IllegalActionError(f"set_map change must be one of {', '.join(CHANGES)}, got {change!r}")
    reason = str(command.get("reason") or "").strip()
    if not reason:
        raise IllegalActionError(f"set_map {change} needs a reason")
    map_id = command.get("map") or mapstate.active_map_id(state)
    a_map = state.get("maps", {}).get(map_id)
    if a_map is None:
        raise IllegalActionError(f"no map {map_id!r} (maps: {', '.join(state.get('maps', {})) or 'none'})")
    if change == "stocker":
        event = _stocker(a_map, command, stockers)
    else:
        event = _CHANGES[change](state, map_id, a_map, command)
    then = event.pop("then", [])
    return [{"type": "map_changed", "change": change, "map": map_id, **event,
             "reason": reason, "text": f"{event['text']} Reason: {reason}"}, *then]


def _fog(state: dict[str, Any], map_id: str, a_map: dict[str, Any], command: dict[str, Any]) -> dict[str, Any]:
    value = command.get("fog")
    area_id = command.get("area")
    if area_id is None:
        if value not in MAP_FOGS:
            raise IllegalActionError(f"the fog of a map must be one of {', '.join(MAP_FOGS)}, got {value!r}")
        if value == "hidden" and map_id == mapstate.active_map_id(state):
            raise IllegalActionError(f"map '{map_id}' cannot become hidden while the party is on it")
        a_map["fog"] = value
        return {"fog": value, "text": f"{a_map['name']} is now {value}.", **_unless(value == "known")}
    an_area = _area(a_map, map_id, area_id)
    if value not in AREA_FOGS:
        raise IllegalActionError(f"the fog of an area must be one of {', '.join(AREA_FOGS)}, got {value!r}")
    if value == "hidden" and an_area["fog"] == "explored":
        raise IllegalActionError(f"area '{area_id}' is explored, so it cannot become hidden")
    scenery = mapstate.set_fog(state, map_id, area_id, value)
    seen = value == "known" and a_map["fog"] != "hidden"
    return {"area": area_id, "fog": value, "text": f"{an_area['name']}, on {a_map['name']}, is now {value}.",
            "then": scenery, **_unless(seen)}


def _fact(state: dict[str, Any], map_id: str, a_map: dict[str, Any], command: dict[str, Any]) -> dict[str, Any]:
    key = str(command.get("key") or "").strip()
    if not key:
        raise IllegalActionError("a fact change needs a key, for example dungeon_level")
    a_map["facts"][key] = command.get("value")
    return {"key": key, "value": command.get("value"),
            "text": f"The fact {key} of {a_map['name']} is now {command.get('value')!r}.", "hidden": True}


def _record(state: dict[str, Any], map_id: str, a_map: dict[str, Any], command: dict[str, Any]) -> dict[str, Any]:
    record = command.get("record")
    if record is not None and not (isinstance(record, str) and record.strip()):
        raise IllegalActionError("the record of a map is the name of a vault record, or null for none")
    a_map["record"] = record.strip() if record else None
    told = f"is now [[{a_map['record']}]]" if record else "is now none"
    return {"record": a_map["record"], "text": f"The record of {a_map['name']} {told}.", "hidden": True}


def _stocker(a_map: dict[str, Any], command: dict[str, Any], stockers: Collection[str]) -> dict[str, Any]:
    stocker = command.get("stocker")
    check_stocker(stocker, stockers)
    a_map["stocker"] = stocker
    return {"stocker": stocker, "text": f"The stocker of {a_map['name']} is now {stocker or 'none'}.", "hidden": True}


def _add_area(state: dict[str, Any], map_id: str, a_map: dict[str, Any], command: dict[str, Any]) -> dict[str, Any]:
    raw = command.get("area")
    if not isinstance(raw, dict):
        raise IllegalActionError("add_area needs an area {id, name, fog?, shape?, terrain?, features?, description?}")
    area_id = str(raw.get("id") or "")
    new_area = {key: raw[key] for key in AREA_KEYS if key in raw}
    new_area.setdefault("fog", "hidden")
    joins = [c for c in command.get("connections") or [] if isinstance(c, dict)]
    changed = {**a_map, "areas": {**a_map["areas"], area_id: new_area}, "connections": [*a_map["connections"], *joins]}
    problems = []
    if not area_id:
        problems.append("the new area has no id")
    elif area_id in a_map["areas"]:
        problems.append(f"area id '{area_id}' is taken on map '{map_id}'; pick another id")
    problems += area_problems(area_id, new_area, a_map.get("size"))
    problems += [p for p in connection_problems(changed) if p not in connection_problems(a_map)]
    problems += [f"connection '{c.get('id')}' does not join the new area" for c in joins if area_id not in (c.get("a"), c.get("b"))]
    if not new_area.get("shape") and not a_map.get("size"):
        problems.append(f"map '{map_id}' has no size, so the engine cannot lay the area out; give it a shape")
    _refuse(f"area {area_id!r} was not added", problems)
    if not new_area.get("shape"):
        fixed = {k: a["shape"] for k, a in a_map["areas"].items() if a.get("shape")}
        try:
            shape = lay_out(tuple(a_map["size"]), fixed, [area_id], [(c["a"], c["b"]) for c in changed["connections"]])
        except LayoutError as exc:
            raise IllegalActionError(f"area {area_id!r} was not added: {exc}; give it a shape") from exc
        new_area["shape"] = shape[area_id]
    a_map["areas"][area_id] = new_area
    a_map["connections"].extend(joins)
    seen = new_area["fog"] != "hidden" and a_map["fog"] != "hidden"
    return {"area": area_id, "connections": [c["id"] for c in joins], "shape": new_area["shape"],
            "text": f"{new_area['name']} appears on {a_map['name']}.", **_unless(seen)}


def _add_link(state: dict[str, Any], map_id: str, a_map: dict[str, Any], command: dict[str, Any]) -> dict[str, Any]:
    raw = command.get("link")
    if not isinstance(raw, dict):
        raise IllegalActionError("add_link needs a link {id, area, label, target?, at?, door?}")
    link = {**{key: raw[key] for key in ("id", "area", "label", "at", "door") if key in raw}, "target": raw.get("target")}
    _check_links(state, map_id, a_map, [*a_map["links"], link], f"link {link.get('id')!r} was not added")
    a_map["links"].append(link)
    return {"link": link["id"], "text": f"A {link['label']} appears in {a_map['areas'][link['area']]['name']}.", "hidden": True}


def _link_target(state: dict[str, Any], map_id: str, a_map: dict[str, Any], command: dict[str, Any]) -> dict[str, Any]:
    link = _link(a_map, map_id, command.get("link"))
    target = command.get("target")
    changed = [{**k, "target": target} if k is link else k for k in a_map["links"]]
    _check_links(state, map_id, a_map, changed, f"the target of link '{link['id']}' was not set")
    link["target"] = dict(target) if target else None
    where = f"{target['map']}/{target['area']}" if target else "no map"
    return {"link": link["id"], "target": link["target"], "text": f"The {link['label']} now leads to {where}.", "hidden": True}


def _remove_link(state: dict[str, Any], map_id: str, a_map: dict[str, Any], command: dict[str, Any]) -> dict[str, Any]:
    link = _link(a_map, map_id, command.get("link"))
    a_map["links"].remove(link)
    return {"link": link["id"], "text": f"The {link['label']} is gone from {a_map['name']}.", "hidden": True}


def _door(state: dict[str, Any], map_id: str, a_map: dict[str, Any], command: dict[str, Any]) -> dict[str, Any]:
    if "link" in command:
        carrier, owner = _link(a_map, map_id, command["link"]), f"link '{command['link']}'"
        areas = {carrier["area"]}
    else:
        carrier = next((c for c in a_map["connections"] if c["id"] == command.get("connection")), None)
        if carrier is None:
            raise IllegalActionError(f"map '{map_id}' has no connection {command.get('connection')!r}")
        owner, areas = f"connection '{carrier['id']}'", {carrier["a"], carrier["b"]}
    fields = command.get("door")
    if fields is not None and not isinstance(fields, dict):
        raise IllegalActionError("door needs the door fields to set, {state?, secret?, trap?, lock_known?}, or null for no door")
    before = _seen_door(carrier)
    door = None
    if fields is not None:
        door = {key: value for key, value in {**carrier.get("door", {}), **fields}.items() if value is not None}
        _refuse(f"the door of {owner} was not changed", door_problems(owner, door))
        carrier["door"] = door
    else:
        carrier.pop("door", None)
    seen = mapstate.visible_area(state, map_id) in areas and _seen_door(carrier) != before
    name = carrier.get("label") or "door"
    told = f"is now {player_door(door)['state']}" if door else "is now an open way with no door"
    # A card goes to the browser, so it carries only the door the player sees; the raw log keeps the whole door.
    shown = player_door(door) if seen and door else door
    return {**({"link": carrier["id"]} if "link" in command else {"connection": carrier["id"]}), "door": shown,
            "text": f"The {name} {told}.", **_unless(seen)}


def _seen_door(carrier: dict[str, Any]) -> Any:
    """What the player sees of the door of `carrier`: None for an unfound secret door, else its player door, or "none"."""
    door = carrier.get("door")
    if secret_unfound(door):
        return None
    return player_door(door) if door else "none"


_CHANGES = {
    "fog": _fog, "fact": _fact, "record": _record, "add_area": _add_area,
    "add_link": _add_link, "link_target": _link_target, "remove_link": _remove_link, "door": _door,
}


def _link(a_map: dict[str, Any], map_id: str, link_id: Any) -> dict[str, Any]:
    found = next((k for k in a_map["links"] if k["id"] == link_id), None)
    if found is None:
        raise IllegalActionError(f"map '{map_id}' has no link {link_id!r} (links: {', '.join(k['id'] for k in a_map['links']) or 'none'})")
    return found


def _check_links(state: dict[str, Any], map_id: str, a_map: dict[str, Any], links: list[dict[str, Any]], what: str) -> None:
    """Refuse `links` as the links of `a_map` when they add a structure problem that the stored links do not have."""
    before = link_problems(state, map_id, a_map)
    _refuse(what, [p for p in link_problems(state, map_id, {**a_map, "links": links}) if p not in before])


def _refuse(what: str, problems: list[str]) -> None:
    if problems:
        raise IllegalActionError(f"{what}: " + "; ".join(problems))


def _area(a_map: dict[str, Any], map_id: str, area_id: Any) -> dict[str, Any]:
    if area_id not in a_map["areas"]:
        raise IllegalActionError(f"map '{map_id}' has no area {area_id!r} (areas: {', '.join(a_map['areas'])})")
    return a_map["areas"][area_id]


def _unless(seen: bool) -> dict[str, Any]:
    return {} if seen else {"hidden": True}
