"""Builds small fake FlexTale tables in a temp data folder, and a campaign on a small FlexTale map."""
import json
from pathlib import Path

from harness_fixtures import BUILTIN_PLUGINS

from solo_roll import OSE_DATA_DIR
from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.plugins.ose import OsePlugin
from solo_roll.harness.plugins.flextale import FlextalePlugin
from solo_roll.rng import ScriptedDice

MAP = {
    "name": "Fake dungeon",
    "areas": {
        "start": {"name": "Start", "shape": [{"rect": [0, 0, 40, 30]}]},
        "area-2": {"name": "Area 2", "shape": [{"rect": [60, 0, 40, 30]}]},
        "chamber": {"name": "Chamber", "shape": [{"rect": [0, 50, 40, 30]}]},
        "dead-end": {"name": "Dead end", "shape": [{"rect": [60, 50, 40, 30]}]},
    },
    "connections": [
        {"id": "start-area-2", "a": "start", "b": "area-2", "label": "east passage"},
        {"id": "start-chamber", "a": "start", "b": "chamber", "label": "south passage"},
        {"id": "start-dead-end", "a": "start", "b": "dead-end", "label": "crawl"},
    ],
    "plugins": {"flextale": {"kinds": {"start": "hall", "area-2": "hall", "chamber": "chamber", "dead-end": "dead-end"}}},
    "stocker": "flextale",
}
"""A FlexTale map as `make` leaves it: the party in `start`, and a hall, a chamber and a dead end around it."""

# Each table maps a d20 range to a result. The map table names a piece by its kind and its ways out,
# which the generator reads from plain words: straight, left, right, 4-way, dead end, obstacle, roll again.
MAP_TABLE = [
    (1, 2, "Straight hall"), (3, 4, "Straight chamber"), (5, 5, "Left turn hall"), (6, 6, "Right turn hall"),
    (7, 7, "Fork left/right hall"), (8, 8, "Right turn chamber"), (9, 10, "Fork straight/left chamber"),
    (11, 12, "Dead end"), (13, 14, "4-way hall"), (15, 16, "Straight hall with obstacle"), (17, 18, "Roll again"),
    (19, 20, "Dead end chamber"),
]
ENCOUNTER = [
    (1, 8, "No Encounter"), (9, 10, "Trap"), (11, 12, "Obstacle"), (13, 14, "Secret"),
    (15, 17, "Combat Encounter"), (18, 18, "Roll Twice"), (19, 20, "Combat and Treasure"),
]
DEFAULT_TABLES: dict[str, list[tuple[int, int, str]]] = {
    "map-generator-a": MAP_TABLE,
    "hallway-encounter-a": ENCOUNTER,
    "chamber-encounter-a": ENCOUNTER,
    "dead-end-encounter-a": ENCOUNTER,
    "trap-a-osr": [(1, 5, "Dart: Save vs breath"), (6, 20, "Pit: Save vs death")],
    "obstacle-a": [
        (1, 5, "Rubble: Strength check"), (6, 10, "Locked door: Strength check"),
        (11, 15, "Trapped and locked door: as a locked door, with a trap"), (16, 20, "Firm: reroll, disadvantage"),
    ],
    "secret-door-a": [(1, 20, "A hidden latch")],
    "combat-encounter-a": [(1, 10, "Two fake goblins"), (11, 20, "One fake ogre")],
    "difficulty-class-a-osr": [
        (1, 1, "Susceptible"), (2, 10, "+2 on roll"),
        (11, 15, "Normal"), (16, 19, "-2 on roll"), (20, 20, "Resistant"),
    ],
    "treasure-a": [
        (1, 1, "Contact Poison"), (2, 2, "No treasure"), (3, 4, "Low Coin"),
        (5, 6, "Low Gems"), (7, 8, "Potion"), (9, 10, "Scroll"),
        (11, 12, "Additional Treasure"), (13, 20, "Favorable Treasure"),
    ],
    "treasure-low-coin-a-osr": [(1, 20, "1d4 gp / 2d4 gp / 3d4 gp / 4d4 gp")],
    "treasure-low-gem-a-osr": [(1, 20, "Agate: 1d4x; 2 gp")],
    "potion-a": [(1, 20, "Fake Healing: heals")],
}


def write_tables(data_dir: Path, tables: dict[str, list[tuple[int, int, str]]] | None = None, drop=()) -> None:
    for name, ranges in (DEFAULT_TABLES if tables is None else tables).items():
        if name in drop:
            continue
        path = data_dir / "tables" / "quickstart" / f"{name}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({
            "name": f"quickstart/{name}", "dice": "d20",
            "ranges": [{"min": lo, "max": hi, "result": text} for lo, hi, text in ranges],
        }))


def make_engine(
    tmp_path: Path, rolls: list[int], drop=(), tables=None, party=None, facts=None, links=(), extra_maps=None,
    stocker="flextale",
):
    """An engine on `MAP` with `links` added to it and `stocker` as its stocker, and `extra_maps` by id beside it."""
    data = tmp_path / "data"
    write_tables(data, tables, drop)
    root = create_campaign(
        tmp_path / "campaign", ["ose", "flextale"], {**MAP, "facts": facts or {}, "links": list(links), "stocker": stocker}, "start",
        party or [{"name": "Brannoc", "abilities": {"STR": 14, "DEX": 12}, "saves": {"breath": 15, "death": 12}}],
        extra_maps=extra_maps,
    )
    factories = {**BUILTIN_PLUGINS, "ose": lambda: OsePlugin(OSE_DATA_DIR, wandering=None), "flextale": lambda: FlextalePlugin(data)}
    return open_campaign(root, ScriptedDice(rolls), factories)


def enter(engine, to="area-2"):
    """Move the party from `start` into an area it has not explored, which rolls the encounter of the area."""
    return engine.act({"type": "move", "to": to})
