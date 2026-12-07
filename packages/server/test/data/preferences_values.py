"""Print preference files that `preferences.py` wrote, what `TablePreferences.read` gives for each, and the file
after one more change.

Run it from the repo root and save the output:
`uv run python packages/server/test/data/preferences_values.py > packages/server/test/data/preferences-values.json`
"""
import json
import tempfile
from pathlib import Path

from solo_roll.harness.preferences import TablePreferences

LAYOUT = {
    "docks": {"left": {"tabs": ["chat"], "open": "chat", "before": None, "width": 420, "collapsed": False}},
    "floating": [{"id": "maps", "x": 40, "y": 60, "w": 380, "h": 440}],
}

SAVED = {"layout": LAYOUT, "map_options": {"grid": True, "labels": False}, "map_snap": {"10": True, "9": False, "level-1": True}, "theme": "survey"}
HAND_EDITED = '{"layout": [1], "map_options": {"grid": true}, "map_snap": "x", "theme": 5, "extra": "Café"}\n'
CHANGE = {"theme": "lantern", "map_snap": {"10": False, "9": True}}


def case(write) -> dict:
    path = Path(tempfile.mkdtemp()) / "preferences.json"
    write(path)
    saved = path.read_text()
    read = TablePreferences(path).read()
    TablePreferences(path).change(CHANGE)
    return {"saved": saved, "read": read, "change": CHANGE, "changed": path.read_text()}


print(json.dumps({
    "python_wrote": case(lambda path: TablePreferences(path).change(SAVED)),
    "hand_edited": case(lambda path: path.write_text(HAND_EDITED)),
}, indent=2, ensure_ascii=False))
