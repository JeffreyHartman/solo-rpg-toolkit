"""Print the values that `test/python.test.ts` checks `src/python.ts` against, as Python computes them.

Run it from the repo root and save the output:
`uv run python packages/server/test/data/python_values.py > packages/server/test/data/python-values.json`

A dict with integer-like keys goes in as JSON text, since `JSON.parse` in the test would reorder its keys.
JavaScript has no float with no fraction, so no case holds one.
"""
import json

TRUTHY = [None, False, True, 0, 1, -1, 0.5, "", "a", " ", [], [0], {}, {"a": None}]

ROUND = [
    (0.5, 0), (1.5, 0), (2.5, 0), (-0.5, 0), (-1.5, 0), (-2.5, 0), (0.49999999999999994, 0), (3.7, 0), (-3.7, 0),
    (2.675, 2), (2.665, 2), (1.005, 2), (0.125, 2), (0.375, 2), (-0.125, 2), (-0.375, 2), (77.5, 1), (77.25, 1),
    (77.75, 1), (12.345, 2), (0.0625, 3), (0.1875, 3), (1.23456789, 5), (1e-07, 2), (123456.785, 2), (5.5, 0),
    (6.5, 0), (0.25, 1), (0.35, 1), (-0.25, 1), (33.333333333333336, 2), (66.66666666666667, 2),
]

STR = [
    None, True, False, 0, -3, 9007199254740991, 0.5, -0.25, 0.1, 1e-05, 0.0001, 123456789.123, 2.5e-07,
    "plain", "it's", 'say "hi"', "both ' and \"", "tab\there", "line\nbreak", "back\\slash", "\x07bell", "café",
    [], [1, "a", None, True], {}, {"a": 1, "b": [1, 2], "c": {"d": "e"}}, [{"x": 0.5}], ["it's"],
]

DUMPS = [
    None, True, 0, -7, 0.5, 1e-05, 123.456, "", "plain", 'q"uote', "back\\slash", "\n\r\t\b\f", "\x00\x1f",
    "\x7f", "\x80", "café", "\u2014", "\U0001f600", "\ud800", [], {}, [1, [2, []], {}], {"a": [1, 2], "b": {"c": None}},
    {"name": "Éowyn", "hp": {"value": 6, "max": 6}},
]

SUM = [
    [0.1] * 10, [1e100, 1.0, -1e100], [], [1, 2, 3], [0.1, 0.2, 0.3], [-0.0], [1e308, -1e308, 1.0], [0.5, -0.25, 1e-17, 3.3],
    [77.5, 77.5, 80.0, 80.0, 82.5], [33.333333333333336, 33.333333333333336, 33.333333333333336],
]

ORDERED = [
    '{"b": 1, "a": 2}',
    '{"2": "two", "1": "one", "x": "ex", "0": "zero"}',
    '{"10": [1, {"3": 3, "1": 1}], "9": null}',
    '{"01": 1, "1": 2, "-1": 3, "4294967295": 4, "4294967294": 5}',
    '[{"5": 5, "4": 4}, "s", 1.5, true]',
]


def main() -> None:
    values = {
        "truthy": [[v, bool(v)] for v in TRUTHY],
        "round": [[x, n, round(x, n)] for x, n in ROUND],
        "str": [[v, str(v)] for v in STR],
        "repr": [[v, repr(v)] for v in STR],
        "sum": [[values, sum(values)] for values in SUM],
        "dumps": [[v, json.dumps(v), json.dumps(v, indent=2)] for v in DUMPS],
        "ordered": [[text, json.dumps(json.loads(text)), _keys(json.loads(text))] for text in ORDERED],
    }
    print(json.dumps(values, indent=2))


def _keys(value):
    """The keys of every dict in `value`, depth first, in the order Python keeps them."""
    if isinstance(value, dict):
        return [list(value), *[k for v in value.values() for k in _keys(v)]]
    if isinstance(value, list):
        return [k for v in value for k in _keys(v)]
    return []


if __name__ == "__main__":
    main()
