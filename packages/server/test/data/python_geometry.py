"""Print the values that `test/geometry.test.ts` checks `src/geometry.ts` against, as `mapgeometry.py` computes them.

It reads the maps of `maps.json` beside it. Run it from the repo root and save the output:
`uv run --extra harness python packages/server/test/data/python_geometry.py > packages/server/test/data/python-geometry.json`
"""
import json
from pathlib import Path

import math
import random

from solo_roll.harness.mapgeometry import LayoutError, gap, inner_point, lay_out, toward

TOWARD = [([0, 0], [30, 40], 10), ([0, 0], [3, 4], 10), ([12.5, 7], [-3.25, 101.75], 10), ([40, 55], [60, 55], 5)]


def main() -> None:
    maps = json.loads((Path(__file__).parent / "maps.json").read_text())
    values = {"inner": {}, "gap": {}, "toward": [[s, e, limit, toward(s, e, limit)] for s, e, limit in TOWARD]}
    for a_map in maps.values():
        areas = a_map["areas"]
        for area_id, area in areas.items():
            values["inner"][area_id] = inner_point(area["shape"], 10)
        for c in a_map["connections"]:
            values["gap"][c["id"]] = gap(areas[c["a"]]["shape"], areas[c["b"]]["shape"], 10)
    values["hypot"] = hypot_cases()
    values["lay_out"] = lay_out_cases(maps)
    values["trig"] = trig_cases()
    print(json.dumps(values, indent=2))


def hypot_cases() -> list[list[float]]:
    """`[x, y, math.hypot(x, y)]` for random pairs, where `Math.hypot` can differ in the last bit."""
    rng = random.Random(3)
    pairs = [(3, 4), (0.1, 0.2), (1e-3, 7.25), (0, 5), (-2.5, 0)]
    pairs += [(rng.uniform(-300, 300), rng.uniform(-300, 300)) for _ in range(400)]
    return [[x, y, math.hypot(x, y)] for x, y in pairs]


def trig_cases() -> list[list[float]]:
    """`[x, math.sin(x), math.cos(x)]` for the angles that `lay_out` takes, and random angles."""
    rng = random.Random(7)
    xs = [2 * math.pi * i / n for n in range(1, 41) for i in range(n)] + [n + 1.0 for n in range(60)]
    xs += [rng.uniform(-120, 120) for _ in range(600)] + [rng.uniform(-1, 1) * 10 ** rng.uniform(-9, 0) for _ in range(100)]
    return [[x, math.sin(x), math.cos(x)] for x in xs]


def lay_out_cases(maps: dict) -> list[dict]:
    """Each layout input with the shapes that `lay_out` gives, or the text of its `LayoutError`."""
    rng = random.Random(5)
    cases = [
        {"size": [100, 100], "fixed": {}, "free": ["a"], "connections": []},
        {"size": [100, 100], "fixed": {"x": [{"rect": [0, 0, 40, 30]}]}, "free": ["a", "b"], "connections": [["x", "a"], ["a", "b"]]},
        {"size": [10, 10], "fixed": {"x": [{"rect": [0, 0, 10, 10]}]}, "free": ["a", "b"], "connections": []},
        {"size": [10.5, 4], "fixed": {"x": [{"rect": [0, 0, 10.5, 4]}]}, "free": ["a"], "connections": []},
        {"size": [100, 100], "fixed": {"x": [{"rect": [10, 10, 80, 80]}]}, "free": ["a", "b", "c"], "connections": []},
        {"size": [100.5, 100], "fixed": {"x": [{"rect": [0, 0, 100.5, 95]}]}, "free": ["a", "b", "c"], "connections": []},
    ]
    hand = maps["hand_made"]
    cases.append({"size": [200, 200], "fixed": {k: a["shape"] for k, a in hand["areas"].items()}, "free": ["new"],
                  "connections": [[c["a"], c["b"]] for c in hand["connections"]] + [["gate", "new"]]})
    for _ in range(30):
        n = rng.randint(1, 14)
        free = [f"area-{i}" for i in range(1, n + 1)]
        links = [[free[rng.randrange(i)], free[i]] for i in range(1, n)]
        size = [rng.choice([100, 200, 240, 300, 600]), rng.choice([80, 150, 300, 420])]
        cases.append({"size": size, "fixed": {}, "free": free, "connections": links})
    for case in cases:
        try:
            case["result"] = lay_out(tuple(case["size"]), case["fixed"], case["free"], [tuple(c) for c in case["connections"]])
        except LayoutError as exc:
            case["error"] = str(exc)
    return cases


if __name__ == "__main__":
    main()
