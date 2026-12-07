"""Print the values that the Referee tests check against, as Python computes them.

Run it from the repo root and save the output:
`uv run python packages/server/test/data/referee_values.py > packages/server/test/data/referee-values.json`
"""
import json

from solo_roll.harness.errors import IllegalActionError
from solo_roll.harness.proposals import _as_int

LEN = ["", "abc", "café", "\U0001f600", "a\U0001f600b—"]

REPLACE = [
    ["a-b-a", "a", "x", 1], ["a-b-a", "a", "x", -1], ["cost $5", "$5", "$&$1", 1], ["aaa", "aa", "b", -1],
    ["none", "z", "y", 1],
]

AS_INT = [12, 12.9, -3.5, "12", " 12 ", "+7", "-0", "12.0", "x", "", None, True, [1], {"a": 1}, "1_000"]

SNAPSHOT = {"name": "Éowyn \U0001f600", "hp": 10, "notes": ["a\tb", "—"], "nothing": None}


def _as_int_result(value):
    try:
        return {"value": _as_int("target", value)}
    except IllegalActionError as exc:
        return {"error": str(exc)}


print(json.dumps({
    "len": [[text, len(text)] for text in LEN],
    "replace": [[*case, case[0].replace(case[1], case[2], case[3])] for case in REPLACE],
    "as_int": [[value, _as_int_result(value)] for value in AS_INT],
    "snapshot": [json.dumps(SNAPSHOT), json.dumps(SNAPSHOT, indent=2)],
}, indent=1))
