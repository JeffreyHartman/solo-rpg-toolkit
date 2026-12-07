"""Print the maps that `test/flextale-layout.test.ts` checks `src/plugins/flextale/layout.ts` against, as `layout.py` makes them.

It writes the fake tables of `tests/flextale_fakes.py` into a temp folder, with a table `map-generator-w` of
result words that test the `\\b` of `_turns`. Run it from the repo root and save the output:
`uv run --extra harness python packages/server/test/data/flextale_values.py > packages/server/test/data/flextale-values.json`
"""
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / "tests"))

from flextale_fakes import DEFAULT_TABLES, write_tables  # noqa: E402

from solo_roll.harness.errors import FlextaleDataError, IllegalActionError  # noqa: E402
from solo_roll.harness.plugins.flextale.layout import make_dungeon  # noqa: E402
from solo_roll.harness.registry import MakeRequest  # noqa: E402
from solo_roll.rng import ScriptedDice  # noqa: E402

WORDS = [
    (1, 1, "Turn leftward hall"), (2, 2, "Right_turn hall"), (3, 3, "Fork ÿleft hall"), (4, 4, "Fork left-right chamber"),
    (5, 5, "Straight2 hall"), (6, 6, "A left, a right, a straight"), (7, 7, "Fork LEFT/Right hall"),
    (8, 8, "Obstacle: rubble"), (9, 20, "Dead end"),
]
OBSTACLES = [
    (1, 1, "Locked door: REROLL"), (2, 2, "Firm:　reroll"), (3, 3, "Trapped LOCKED DOOR: x"), (4, 20, "Rubble: lock"),
]

CASES = [
    ([1, 1, 3], {"count": 3}, {}),
    ([1, 3, 11], {"count": 3}, {}),
    ([13, 1], {"count": 2}, {}),
    ([13, 1, 1, 1, 1], {"count": 5}, {}),
    ([1, 11], {"count": 12}, {}),
    ([6, 5, 5, 5], {"count": 12}, {}),
    ([1, 15, 16, 6], {"count": 2}, {}),
    ([1, 15, 11], {"count": 2}, {}),
    ([1, 15, 1], {"count": 2}, {}),
    ([17, 11], {"count": 12}, {}),
    ([7, 1, 11, 1], {"count": 4, "down": True}, {}),
    ([1, 1], {"count": 2}, {}),
    ([13, 8, 9, 3, 19, 4, 5, 1, 2, 11, 11, 11, 11, 11], {"count": 12, "down": True}, {}),
    ([1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 9, 9, 9, 9, 9, 9], {"count": 12}, {"difficulty_context": "W"}),
    ([8, 2, 4, 1, 3, 9], {"count": 3}, {"difficulty_context": "W"}),
    ([17] * 10, {"count": 3}, {}),
    ([1], {"count": 0}, {}),
]


def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        data = Path(tmp)
        write_tables(data, {**DEFAULT_TABLES, "map-generator-w": WORDS, "obstacle-w": OBSTACLES})
        out = []
        for rolls, params, facts in CASES:
            request = MakeRequest(params={"count": 12, "down": False, **params}, facts=facts, settings=None, dice=ScriptedDice(rolls))
            try:
                made = make_dungeon(data, request)
            except (FlextaleDataError, IllegalActionError) as exc:
                made = {"error": type(exc).__name__, "message": str(exc).replace(str(data), "<data>")}
            out.append({"rolls": rolls, "params": params, "facts": facts, "made": made})
    print(json.dumps({"words": WORDS, "obstacles": OBSTACLES, "cases": out}, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
