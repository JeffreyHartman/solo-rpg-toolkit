"""Print the values that the Referee tests check against, as Python computes them.

Run it from the repo root and save the output:
`uv run python packages/server/test/data/referee_values.py > packages/server/test/data/referee-values.json`
"""
import json
import tempfile
from pathlib import Path

from solo_roll.harness.errors import IllegalActionError
from solo_roll.harness.proposals import _as_int
from solo_roll.harness.referee.tools import ENGINE_TOOLS

LEN = ["", "abc", "café", "\U0001f600", "a\U0001f600b—"]

REPLACE = [
    ["a-b-a", "a", "x", 1], ["a-b-a", "a", "x", -1], ["cost $5", "$5", "$&$1", 1], ["aaa", "aa", "b", -1],
    ["none", "z", "y", 1],
]

AS_INT = [12, 12.9, -3.5, "12", " 12 ", "+7", "-0", "12.0", "x", "", None, True, [1], {"a": 1}, "1_000", "\uff11\uff12", "\ufeff12", "\x1f12\x85", "\x8512\xa0",
          "\u0661_\u0662", "\U0001d7d0\U0001d7ff", "1__0"]

STRIP = ["", " a ", "\x1c fs text \x85", "\ufeff bom text \ufeff", "\x1f x \x1d\x1e", "\u3000a\u2028\xa0\u200b"]

READ_TEXT = ["a\r\nb\rc\nd", "intro\r\n%% engine:begin %%\r\n", "\r\r\n\n", "no break", "caf\u00e9\u2028x\x85"]

SNAPSHOT = {"name": "Éowyn \U0001f600", "hp": 10, "notes": ["a\tb", "—"], "nothing": None}


def _as_int_result(value):
    try:
        return {"value": _as_int("target", value)}
    except IllegalActionError as exc:
        return {"error": str(exc)}


def _read_text(text):
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "note.md"
        path.write_bytes(text.encode("utf-8"))
        return path.read_text(encoding="utf-8")


print(json.dumps({
    "len": [[text, len(text)] for text in LEN],
    "replace": [[*case, case[0].replace(case[1], case[2], case[3])] for case in REPLACE],
    "as_int": [[value, _as_int_result(value)] for value in AS_INT],
    "strip": [[text, text.strip()] for text in STRIP],
    "read_text": [[text, _read_text(text)] for text in READ_TEXT],
    "tools": [[tool.name, tool.description] for tool in ENGINE_TOOLS],
    "snapshot": [json.dumps(SNAPSHOT), json.dumps(SNAPSHOT, indent=2)],
}, indent=1))
