"""The FlexTale `make` procedure: a whole dungeon level rolled on the map generator table, before play.

Each roll gives one piece: a hall, a chamber or a dead end, and the ways out of it relative to the way in
(straight, left, right). Pieces fill squares of `CELL` map units on a grid. The level grows breadth first
from the entrance, which the party enters from the south. A way out into a filled square, and every way
out once the level has its area count, becomes a wall. The way into a chamber has a closed door. A piece
with an obstacle rolls the obstacle table, and a locked door there locks the way in, with a hidden trap
when the result names one.
"""
import re
from collections import deque
from pathlib import Path
from typing import Any

from ...errors import FlextaleDataError, IllegalActionError
from ...registry import MakeRequest
from .tabledata import CONTEXT_FACT, roll

__all__ = ["CELL", "DEFAULT_COUNT", "MAKE_PARAMS", "make_dungeon", "piece_kind"]

CELL = 60
"""The side of the square that one piece fills, in map units."""
HALF_WIDTH = 5
"""Half the width of a hall and of a doorway."""
MARGIN = 10
"""The space between the edge of a square and the walls of a chamber in it."""
DEFAULT_COUNT = 12
MAX_REROLLS = 10
STEP = {"n": (0, -1), "e": (1, 0), "s": (0, 1), "w": (-1, 0)}
TURN = {"straight": 0, "left": -1, "right": 1}
SIDES = "nesw"
SIDE_NAME = {"n": "north", "e": "east", "s": "south", "w": "west"}

MAKE_PARAMS = {
    "count": {"type": "integer", "label": "Areas", "default": DEFAULT_COUNT},
    "down": {"type": "boolean", "label": "Stairs down in the farthest area", "default": False},
}


def piece_kind(result: str) -> str:
    """The FlexTale area kind that a map generator result names: `dead-end`, `chamber`, or `hall`."""
    low = result.lower()
    if "dead end" in low:
        return "dead-end"
    return "chamber" if "chamber" in low else "hall"


def make_dungeon(data_dir: Path, request: MakeRequest) -> dict[str, Any]:
    count = request.params["count"]
    if count < 1:
        raise IllegalActionError(f"the FlexTale dungeon needs a count of 1 or more areas, got {count}")
    letter = _letter(request)
    pieces: dict[str, dict[str, Any]] = {}
    filled: dict[tuple[int, int], str] = {}
    connections: list[dict[str, Any]] = []
    ways: deque[tuple[str, str]] = deque()

    def place(cell: tuple[int, int], heading: str, depth: int) -> tuple[str, dict[str, Any]]:
        result = _roll_piece(data_dir, letter, request)
        area_id = f"area-{len(pieces) + 1}"
        piece = {"cell": cell, "kind": piece_kind(result), "room": "chamber" in result.lower(),
                 "sides": {_back(heading)}, "depth": depth}
        pieces[area_id] = piece
        filled[cell] = area_id
        ways.extend((area_id, _turn(heading, turn)) for turn in _turns(result))
        return area_id, piece | {"obstacle": "obstacle" in result.lower()}

    place((0, 0), "n", 0)
    while ways and len(pieces) < count:
        from_id, side = ways.popleft()
        dx, dy = STEP[side]
        x, y = pieces[from_id]["cell"]
        cell = (x + dx, y + dy)
        if cell in filled:
            continue
        new_id, piece = place(cell, side, pieces[from_id]["depth"] + 1)
        pieces[from_id]["sides"].add(side)
        door = _door(data_dir, letter, request) if piece["obstacle"] else None
        if door is None and piece["room"]:
            door = {"state": "closed"}
        connection = {"id": f"{from_id}-{new_id}", "a": from_id, "b": new_id,
                      "label": f"{SIDE_NAME[side]} {'door' if door else 'passage'}"}
        if door:
            connection["door"] = door
        connections.append(connection)
    return {"map": _map(pieces, connections, request.params["down"]), "entrance": "area-1"}


def _map(pieces: dict[str, dict[str, Any]], connections: list[dict[str, Any]], down: bool) -> dict[str, Any]:
    xs = [p["cell"][0] for p in pieces.values()]
    ys = [p["cell"][1] for p in pieces.values()]
    left, top = min(xs), min(ys)
    areas = {}
    for number, (area_id, piece) in enumerate(pieces.items(), start=1):
        x, y = (piece["cell"][0] - left) * CELL, (piece["cell"][1] - top) * CELL
        shape = _room(x, y, piece["sides"]) if piece["room"] else [_hall(x, y, piece["sides"])]
        areas[area_id] = {"name": f"Area {number}", "fog": "hidden", "shape": shape}
    links = []
    if down:
        deepest = max(p["depth"] for p in pieces.values())
        far = next(k for k, p in pieces.items() if p["depth"] == deepest)
        links.append({"id": "stairs-down", "area": far, "label": "stairs down", "target": None})
    return {
        "name": "Dungeon",
        "size": [(max(xs) - left + 1) * CELL, (max(ys) - top + 1) * CELL],
        "ground": "rock",
        "areas": areas,
        "connections": connections,
        "links": links,
        "plugins": {"flextale": {"kinds": {k: p["kind"] for k, p in pieces.items()}}},
    }


def _hall(x: float, y: float, sides: set[str]) -> dict[str, Any]:
    """A hall: a square of one hall width in the middle, with an arm out to the edge on each side in `sides`."""
    cx, cy, h = x + CELL / 2, y + CELL / 2, HALF_WIDTH
    points = [(cx - h, cy - h)]
    if "n" in sides:
        points += [(cx - h, y), (cx + h, y)]
    points.append((cx + h, cy - h))
    if "e" in sides:
        points += [(x + CELL, cy - h), (x + CELL, cy + h)]
    points.append((cx + h, cy + h))
    if "s" in sides:
        points += [(cx + h, y + CELL), (cx - h, y + CELL)]
    points.append((cx - h, cy + h))
    if "w" in sides:
        points += [(x, cy + h), (x, cy - h)]
    return {"poly": [[px, py] for px, py in points]}


def _room(x: float, y: float, sides: set[str]) -> list[dict[str, Any]]:
    """A chamber: a square inside the cell, with a doorway out to the edge on each side in `sides`."""
    inner, h, mid = CELL - 2 * MARGIN, HALF_WIDTH, CELL / 2
    parts = [{"rect": [x + MARGIN, y + MARGIN, inner, inner]}]
    doorways = {
        "n": [x + mid - h, y, 2 * h, MARGIN], "s": [x + mid - h, y + CELL - MARGIN, 2 * h, MARGIN],
        "w": [x, y + mid - h, MARGIN, 2 * h], "e": [x + CELL - MARGIN, y + mid - h, MARGIN, 2 * h],
    }
    return parts + [{"rect": doorways[side]} for side in SIDES if side in sides]


def _turns(result: str) -> list[str]:
    """The ways out of a piece relative to its way in, in the order the level grows them."""
    low = result.lower()
    if "dead end" in low:
        return []
    if "4-way" in low:
        return ["straight", "left", "right"]
    named = [turn for turn in TURN if re.search(rf"\b{turn}\b", low)]
    return named or ["straight"]


def _turn(heading: str, turn: str) -> str:
    return SIDES[(SIDES.index(heading) + TURN[turn]) % 4]


def _back(heading: str) -> str:
    return SIDES[(SIDES.index(heading) + 2) % 4]


def _roll_piece(data_dir: Path, letter: str, request: MakeRequest) -> str:
    for _ in range(MAX_REROLLS):
        result = roll(data_dir, f"map-generator-{letter}", request.dice)["result"]
        if not result.lower().startswith("roll again"):
            return result
    raise FlextaleDataError(f"table map-generator-{letter} kept asking to roll again")


def _door(data_dir: Path, letter: str, request: MakeRequest) -> dict[str, Any] | None:
    """The door that an obstacle puts on the way in: locked, and trapped when the result names a trap. None for no door."""
    for _ in range(MAX_REROLLS):
        result = roll(data_dir, f"obstacle-{letter}", request.dice)["result"]
        if re.match(r"^[^:]*:\s*reroll", result, re.IGNORECASE):
            continue
        low = result.split(":")[0].lower()
        if "door" not in low or "lock" not in low:
            return None
        door: dict[str, Any] = {"state": "locked"}
        if "trap" in low:
            door["trap"] = {"state": "hidden", "text": result, "resets": False}
        return door
    raise FlextaleDataError(f"table obstacle-{letter} kept asking for a reroll")


def _letter(request: MakeRequest) -> str:
    value = request.facts.get(CONTEXT_FACT)
    if value is None:
        value = request.settings.get("difficulty", "context", "A") if request.settings is not None else "A"
    return str(value).lower()
