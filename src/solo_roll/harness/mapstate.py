"""The map helpers: the only code that reads or writes the map and the party area in the engine state."""
from typing import Any

__all__ = [
    "add_area", "add_open_exit", "area", "areas", "close_open_exit", "connect", "exits", "has_map",
    "hide_unknown_areas", "is_known", "move_party", "open_exits", "party_area", "reveal", "start_map",
]


def start_map(state: dict[str, Any], map_data: dict[str, Any], start: str) -> None:
    """Put the map from `map_data` into `state`, with the party in `start`, the only known area."""
    state["map"] = {
        "areas": {area_id: {**a, "known": area_id == start} for area_id, a in map_data["areas"].items()},
        "connections": list(map_data.get("connections", [])),
        "open_exits": list(map_data.get("open_exits", [])),
    }
    state["party"]["area"] = start


def areas(state: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Every area of the map by id. Change an area only through the helpers here."""
    return state["map"]["areas"]


def area(state: dict[str, Any], area_id: str) -> dict[str, Any] | None:
    return state["map"]["areas"].get(area_id)


def is_known(state: dict[str, Any], area_id: str) -> bool:
    return bool(state["map"]["areas"][area_id].get("known"))


def party_area(state: dict[str, Any]) -> str:
    """The id of the area that holds the party."""
    return state["party"]["area"]


def move_party(state: dict[str, Any], area_id: str) -> None:
    """Put the party in `area_id`. It reveals nothing; call `reveal` for that."""
    state["party"]["area"] = area_id


def reveal(state: dict[str, Any], area_id: str) -> bool:
    """Make `area_id` known. Return True when it was not known before."""
    target = state["map"]["areas"][area_id]
    if target.get("known"):
        return False
    target["known"] = True
    return True


def exits(state: dict[str, Any], area_id: str) -> list[tuple[dict[str, Any], str]]:
    """Return each connection that touches `area_id`, with the area on its far side."""
    found = []
    for connection in state["map"]["connections"]:
        if connection["a"] == area_id:
            found.append((connection, connection["b"]))
        elif connection["b"] == area_id:
            found.append((connection, connection["a"]))
    return found


def add_area(state: dict[str, Any], area_id: str, new_area: dict[str, Any]) -> None:
    state["map"]["areas"][area_id] = new_area


def connect(state: dict[str, Any], connection: dict[str, Any]) -> None:
    """Add `connection`, a dict with `id`, `a`, `b` and an optional `label`."""
    state["map"]["connections"].append(connection)


def open_exits(state: dict[str, Any], area_id: str) -> list[dict[str, Any]]:
    """The exits of `area_id` that lead to no area yet."""
    return [e for e in state["map"].get("open_exits", []) if e["area"] == area_id]


def add_open_exit(state: dict[str, Any], exit_: dict[str, Any]) -> None:
    """Add `exit_`, a dict with `id`, `area`, `side` and `label`."""
    state["map"].setdefault("open_exits", []).append(exit_)


def close_open_exit(state: dict[str, Any], exit_id: str) -> None:
    state["map"]["open_exits"] = [e for e in state["map"].get("open_exits", []) if e["id"] != exit_id]


def has_map(state: dict[str, Any]) -> bool:
    return "map" in state


def hide_unknown_areas(state: dict[str, Any]) -> None:
    """Drop from `state` each area that is not known, with its connections and open exits.

    It changes `state` in place, so pass a copy.
    """
    shown = state["map"]
    kept = {k: a for k, a in shown["areas"].items() if a.get("known", True)}
    shown["areas"] = kept
    shown["connections"] = [c for c in shown.get("connections", []) if c["a"] in kept and c["b"] in kept]
    if "open_exits" in shown:
        shown["open_exits"] = [e for e in shown["open_exits"] if e["area"] in kept]
