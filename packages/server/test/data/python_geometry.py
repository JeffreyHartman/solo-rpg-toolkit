"""Print the values that `test/geometry.test.ts` checks `src/geometry.ts` against, as `mapgeometry.py` computes them.

It reads the maps of `maps.json` beside it. Run it from the repo root and save the output:
`uv run --extra harness python packages/server/test/data/python_geometry.py > packages/server/test/data/python-geometry.json`
"""
import json
from pathlib import Path

from solo_roll.harness.mapgeometry import gap, inner_point, toward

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
    print(json.dumps(values, indent=2))


if __name__ == "__main__":
    main()
