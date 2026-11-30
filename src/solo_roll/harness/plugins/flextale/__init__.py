"""The FlexTale generator plugin: explores an open exit by rolling the map generator table.

Its open exits live in the plugin-only data of the active map, `plugins["flextale"]["open_exits"]`.
"""
from pathlib import Path
from typing import Any

from ....tables import TableNotFoundError, roll_table
from ...errors import FlextaleDataError, IllegalActionError
from ...mapstate import add_area, area, area_bounds, areas, connect, explore_area, move_party, party_area, plugin_data
from ...moves import moved_event
from ...registry import Action, CommandContext, Event, Registry, wake
from . import checks, encounters, outcomes, simple_ai, treasure
from .rule_index import RULES, table_rule
from .tabledata import CONTEXT_FACT, CONTEXTS

__all__ = ["FlextalePlugin", "open_exits"]

MAP_TABLE = "quickstart/map-generator-a"
AREA_W, AREA_H, GAP = 40, 30, 20
"""The size of a new area and the space beside it, in map units."""
OPPOSITE = {"n": "s", "s": "n", "e": "w", "w": "e"}


REFEREE_GUIDE = """## Generator: FlexTale

- When the party explores a new area, the engine rolls what it holds. Read `encounter.current` in the state and describe exactly that: do not add traps, obstacles, secrets or monsters.
- A trap or obstacle with status `open` waits for a check. Propose `encounter_check` for the character; the engine sets the target number from the DC table.
- Monsters act through the engine's Simple AI. Never decide what a monster does or how much damage it deals.
- Treasure comes only from the `treasure` procedure, and the engine puts it into the party gear and coins.
"""


class FlextalePlugin:
    name = "flextale"
    kind = "generator"

    def __init__(self, data_dir: Path, ruleset: str = "osr"):
        """`data_dir` holds the imported tables. `ruleset` is the importer's suffix for per-ruleset tables."""
        self._data_dir = Path(data_dir)
        self._ruleset = ruleset

    def register(self, registry: Registry) -> None:
        registry.add_command("explore", self._explore)
        registry.add_action_provider(_explore_actions)
        registry.add_referee_guide(REFEREE_GUIDE)
        registry.add_rules(RULES)
        outcomes.register(registry)
        checks.register(registry)
        treasure.register(registry, self._data_dir, self._ruleset)
        simple_ai.register(registry, self._data_dir)
        registry.add_state_default("encounter", encounters.initial_encounter)
        registry.add_setting("difficulty", "context", "Difficulty context", CONTEXTS, "A")
        registry.add_map_fact(
            self, CONTEXT_FACT, None, f"The FlexTale difficulty context of the map ({', '.join(CONTEXTS)}), or null for the campaign setting."
        )
        registry.add_trigger("area_revealed", encounters.reveal_trigger(self._data_dir, self._ruleset))
        registry.add_trigger("turn", encounters.rest_trigger(self._data_dir, self._ruleset))
        registry.add_trigger("moved", encounters.backtrack_trigger(self._data_dir, self._ruleset))

    def _explore(
        self, state: dict[str, Any], command: dict[str, Any], ctx: CommandContext
    ) -> list[Event]:
        if state.get("combat"):
            raise IllegalActionError("the party cannot explore during combat")
        here = party_area(state)
        used = next((e for e in open_exits(state, here) if e["id"] == command.get("exit")), None)
        if used is None:
            raise IllegalActionError(f"no unexplored exit '{command.get('exit')}' in '{here}'")
        try:
            rolled = roll_table(MAP_TABLE, self._data_dir, ctx.dice)
        except TableNotFoundError as exc:
            raise FlextaleDataError(
                f"FlexTale tables not found in {self._data_dir}; run `solo-flextale-import <pdf>` first"
            ) from exc

        _close_open_exit(state, used["id"])
        source_area = area(state, here)
        new_id = _new_area_id(state)
        x, y = _place(state, source_area, used["side"])
        name = f"Area {len(areas(state)) + 1}"
        add_area(state, new_id, {
            "name": name,
            "description": rolled["result"],
            "shape": [{"rect": [x, y, AREA_W, AREA_H]}],
            "kind": _area_kind(rolled["result"]),
        })
        connection_id = f"{here}-{new_id}"
        connect(state, {"id": connection_id, "a": here, "b": new_id, "label": used["label"]})
        entry = OPPOSITE[used["side"]]
        for side in "nesw":
            if side != entry:
                _add_open_exit(
                    state,
                    {"id": f"{new_id}-{side}", "area": new_id, "side": side, "label": f"{_SIDE_NAME[side]} exit"},
                )
        move_party(state, new_id)
        explore_area(state, new_id)
        return [
            {
                "type": "mechanics",
                "text": f"Map generator: rolled {rolled['roll']} on {rolled['dice']}: {rolled['result']}",
                "procedure": "map-generator",
                "outcome": _area_kind(rolled["result"]),
                "dice": rolled["dice"],
                "rolls": rolled["rolls"],
                "total": rolled["roll"],
                "rule": table_rule(MAP_TABLE),
                "detail": f"{rolled['dice']} {rolled['roll']}",
            },
            {"type": "area_revealed", "area": new_id, "text": f"New area: {name}."},
            wake(f"the party explores a new area, {name}"),
            moved_event(state, here, new_id, connection_id),
        ]


def _area_kind(result: str) -> str:
    low = result.lower()
    if "dead end" in low:
        return "dead-end"
    return "chamber" if "chamber" in low else "hall"


_SIDE_NAME = {"n": "north", "e": "east", "s": "south", "w": "west"}


def _explore_actions(state: dict[str, Any]) -> list[Action]:
    return [
        {
            "id": f"explore:{e['id']}",
            "label": f"Explore the {e['label']}",
            "command": {"type": "explore", "exit": e["id"]},
            "marker": {"area": e["area"], "side": e["side"]},
        }
        for e in open_exits(state, party_area(state))
    ]


def open_exits(state: dict[str, Any], area_id: str) -> list[dict[str, Any]]:
    """The exits of `area_id` on the active map that lead to no area yet."""
    return [e for e in plugin_data(state, "flextale").get("open_exits", []) if e["area"] == area_id]


def _add_open_exit(state: dict[str, Any], exit_: dict[str, Any]) -> None:
    """Add `exit_`, a dict with `id`, `area`, `side` and `label`."""
    plugin_data(state, "flextale").setdefault("open_exits", []).append(exit_)


def _close_open_exit(state: dict[str, Any], exit_id: str) -> None:
    data = plugin_data(state, "flextale")
    data["open_exits"] = [e for e in data.get("open_exits", []) if e["id"] != exit_id]


def _new_area_id(state: dict[str, Any]) -> str:
    n = len(areas(state)) + 1
    while f"area-{n}" in areas(state):
        n += 1
    return f"area-{n}"


def _place(state: dict[str, Any], src: dict[str, Any], side: str) -> tuple[float, float]:
    """Put a new area beside `src` on `side`, sliding it along the wall until it overlaps nothing."""
    sx, sy, sw, sh = area_bounds(src) or (0, 0, 0, 0)
    x, y = sx, sy
    if side == "e":
        x = sx + sw + GAP
    elif side == "w":
        x = sx - AREA_W - GAP
    elif side == "s":
        y = sy + sh + GAP
    else:
        y = sy - AREA_H - GAP
    step = (0, AREA_H + 10) if side in "ew" else (AREA_W + 10, 0)
    while any(_overlaps(x, y, area_bounds(other)) for other in areas(state).values()):
        x, y = x + step[0], y + step[1]
    return x, y


def _overlaps(x: float, y: float, other: tuple[float, float, float, float] | None) -> bool:
    if other is None:
        return False
    ox, oy, ow, oh = other
    return not (x + AREA_W <= ox or ox + ow <= x or y + AREA_H <= oy or oy + oh <= y)
