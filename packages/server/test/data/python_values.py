"""Print the values that `test/python.test.ts` checks `src/python.ts` against, as Python computes them.

Run it with Python 3.12, the version of the deleted Python harness, from the repo root and save the output. Another
version gives other messages:
`python3.12 packages/server/test/data/python_values.py > packages/server/test/data/python-values.json`

A dict with integer-like keys goes in as JSON text, since `JSON.parse` in the test would reorder its keys.
JavaScript has no float with no fraction, so no case holds one. The `walk` and `resolve` cases run on the folder tree
of `TREE`, which the test makes again in a temp folder.
"""
import copy
import errno
import json
import os
import re
import tempfile
from pathlib import Path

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

JSON_ERRORS = [
    "", "   ", "{nope", "[]", "{}", '{"a": 1,}', "[1,]", "[1 2]", '{"a" 1}', '{"a": }', '{"a": 1', "[", "{", '"abc',
    '"a\\qb"', '"\\u12"', '"\\u12x4"', '"\\ud800\\u12x4"', '"tab\there"', "nul", "-", "01", "1.", "1e", "1e+",
    "-Infinity", "NaN", "\ufeff{}", '{"a": 1}\n\nx', "line1\n  [1,\n  ?]", '"caf\u00e9" x', "[1, 2]]", '{"k": [true, fals]}',
    '"\\u00e9"', "[1e5, -0.5, 2E-3]", "[1,\n  ?]", '"\U0001f600" x', '"\\"', "{\"a\":1 , \"b\" : [ ] }",
]


def _json_error(text: str) -> str | None:
    try:
        json.loads(text)
    except json.JSONDecodeError as exc:
        return str(exc)
    return None


FORMAT_G = [
    0, 100, 12.5, -7.25, 1e6, 1234567, 999999.5, 1234565, 0.0001, 0.00001234, 123456.5, 0.1 + 0.2, 1e21, 2.5e-7, 60.000000001,
    200, 1e16, -0.0001, 33.333333333333336,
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
    '{"__proto__": 5, "a": 1}',
    '{"type": "move", "__proto__": {"to": "hall"}}',
    '{"10": {"2": "a", "1": "b"}, "9": [{"3": 0, "0": 1}], "a": 1}',
]

# Each case: the first entries of a dict, then ("set", key, value) and ("del", key) steps.
DICT_OPS = [
    [[["10", 1], ["9", 2]], [["set", "1", 3], ["del", "10"], ["set", "10", 4]]],
    [[["b", 1], ["a", 2]], [["set", "b", 3], ["del", "zz"]]],
    [[["a", 1]], [["set", "__proto__", 2], ["set", "0", 3]]],
]


def _dict_ops(entries, steps):
    dict_ = dict(entries)
    for step in steps:
        if step[0] == "set":
            dict_[step[1]] = step[2]
        else:
            dict_.pop(step[1], None)
    return [entries, steps, list(dict_), json.dumps(dict_)]

FORMAT_03 = [0, 7, 42, 999, 1000, 12345, -5, -42, -100]

MIN = [[3, 1, 1], [2], [5, 5], [0.5, -0.0, 0.0], [-1, -3, -3, 2]]

# str.strip() cases. The strings hold the characters where Python and JavaScript's trim() differ: the file
# separators, NEL, the BOM, and the space categories Zs, Zl and Zp.
STRIP = [
    "  Wren  ", "\tWren\n", "Wren", "", "  ", "\x1cWren\x1d", "\x1eWren\x1f", "\x85Wren\x85",
    "\u00a0Wren\u00a0", "\u1680Wren\u1680", "\u2000Wren\u2000", "\u2028Wren\u2028",
    "\u2009Wren\u2009", "\u2029Wren\u2029", "\u202fWren\u202f", "\u205fWren\u205f",
    "\u3000Wren\u3000", "\ufeffWren\ufeff",
]

# int() of a string: Unicode decimal digits, underscores between digits, and the whitespace of str.strip().
INT = [
    "3", " -42 ", "+7", "1_000", "\u0663\u0662", " 1_\u0662 ", "\U0001D7D7", "-\U0001D7D8\U0001D7D9", "\u0e53",
    "\u00a08000\u2028", "1__2", "_1", "1_", "x", "", " ", "1.0", "\u00b2", "\u2163", "\ufeff1",
]


def _int(text: str) -> int | None:
    try:
        return int(text)
    except ValueError:
        return None


# Pairs of JSON values for ==, where True == 1 and False == 0 at each depth.
EQUAL = [
    [1, True], [0, False], [1, 1.0], [True, 1.0], [2, True], [[1], [True]], [{"a": 0}, {"a": False}],
    [{"a": 1, "b": 2}, {"b": 2, "a": 1}], [[1, 2], [2, 1]], [None, False], ["1", 1], [[], {}], [[1], [1, 1]],
    [{"a": 1}, {"a": 1, "b": 1}], [None, None], ["x", "x"],
]

TUPLE_REPR = [[], ["player"], ["player", "referee"], ["closed", "locked"], ["x", 1, None, True]]

TREE = {
    "folders": ["b/c", "real", "empty", ".hidden"],
    "files": ["z.md", "B.md", "\u00e9.md", "b/c/a.md", "real/a.md", ".hidden/h.md", "real/notes.txt"],
    "links": {"link": "real", "filelink.md": "z.md", "broken.md": "nowhere.md", "b/up": "..", "sl": "b/c", "loop": "loop",
              "ping": "pong", "pong": "ping"},
}

RESOLVE = [
    "z.md", "link/a.md", "filelink.md", "broken.md", "missing/b.md", "link/missing/c.md", "b/up/real/a.md",
    "sl/../c/a.md", "sl/../real/a.md", "sl/../../z.md", "missing/../z.md", "b/./c//a.md",
]

RESOLVE_LOOPS = ["loop", "loop/x.md", "link/../loop", "ping", "ping/a.md"]


def _tree_values() -> dict:
    """The files that `os.walk` lists and the `Path.resolve` results, relative to the root of `TREE`."""
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp).resolve() / "tree"
        for folder in TREE["folders"]:
            (root / folder).mkdir(parents=True)
        for file in TREE["files"]:
            (root / file).write_text("")
        for name, target in TREE["links"].items():
            (root / name).symlink_to(target)
        walked = sorted(os.path.relpath(os.path.join(d, f), root) for d, _, fs in os.walk(root) for f in fs)
        resolved = [[path, os.path.relpath((root / path).resolve(), root)] for path in RESOLVE]
        loops = [[path, _loop_error(root / path, root)] for path in RESOLVE_LOOPS]
        missing = sorted(f for _, _, fs in os.walk(root / "missing") for f in fs)
    return {"tree": TREE, "walk": walked, "walk_missing": missing, "resolve": resolved, "resolve_loops": loops}


def _loop_error(path: Path, root: Path) -> str:
    """The message of the RuntimeError of `path.resolve()`, with `root` cut from the path in it."""
    try:
        path.resolve()
    except RuntimeError as error:
        return str(error).replace(f"{root}/", "")
    raise AssertionError(f"no loop in {path}")

OR_FALLBACK = "x"
GET_DICT = {"a": None, "b": 1, "toString": 2}
GET_KEYS = ["a", "b", "c", "toString", "constructor", "__proto__", "1", 3, None]
SPLITLINES = [
    "", "a", "a\n", "a\n\nb", "a\r\nb", "a\rb\vc\x1cd\x1de\x1ef\x85g\u2028h\u2029i\fj", "\n", "\r\n\r\n", "a\n\r", "é\nü",
]
OS_PATHS = ["/nonexist/x.md", "/tmp", "it's", "a b\\c"]
OS_ERRNOS = ["ENOENT", "EACCES", "EEXIST", "ENOTDIR", "EISDIR", "EIO", "ELOOP", "ENAMETOOLONG"]
INDEX_ITEMS = ["a", "b", "c"]
INDEX_AT = [0, 1, 2, -1, -2, -3, 3, -4, 10]
INT_OF = [True, False, 2.9, -2.9, 0.5, -0.5, " 3 ", "\u0663", "1_0", 7, -7, "x", "2.5", "", "1__0", "_1", None, [], {}, [1], {"a": 1}]
LIST_OF = ["abc", "", "é\U0001f600", [1, "a"], [], {"a": 1, "b": 2}, {}, 3, None, True, 2.5]
HASHABLE = [None, True, 1, 2.5, "a", [], [1], {}, {"a": 1}]
TYPE_NAMES = [None, True, 0, 3, -1, 0.5, "", "a", [], [0], {}, {"a": None}]
ITEM_DICT = {"a": 1, "b": None, "toString": 3}
ITEM_KEYS = ["a", "b", "c", "toString", "constructor", "it's", ""]
INT_TEXT = INT + ["+5", "-0", "  -1_\u0662  ", "1_000_000", "٣٣", "²", "\x1c1\x1c", "0x10"]
DIGIT_STRINGS = ["", "12", "\u00b2", "\u0663", "a", "1.5", " 1", "\u2460", "\u2469", "\U00010a40", "1a"]
JSON_NUMBERS = ["0", "-0", "7", "-12", "1.0", "1e0", "1E5", "2.50", "-0.0", "123456789012345678901234567890", "1e-2", "10"]
CODE_POINT_STRINGS = ["a", "B", "", "ab", "abc", "\uffff", "\U00010000", "\ud7ff", "\ue000", "\U0001f600", "z", "Z", "é"]


def _int_text(text: str) -> str | None:
    """`str(int(text))`, or None where `int` raises."""
    try:
        return str(int(text))
    except ValueError:
        return None


def _outcome(call):
    """The result of `call`, or `["raises", type name, message]`."""
    try:
        return call()
    except Exception as error:
        return ["raises", type(error).__name__, str(error)]


def _all_code_points(test) -> list[int]:
    return [code for code in range(0x110000) if not 0xD800 <= code <= 0xDFFF and test(chr(code))]


def main() -> None:
    values = {
        "truthy": [[v, bool(v)] for v in TRUTHY],
        "round": [[x, n, round(x, n)] for x, n in ROUND],
        "str": [[v, str(v)] for v in STR],
        "repr": [[v, repr(v)] for v in STR],
        "sum": [[values, sum(values)] for values in SUM],
        "format_g": [[x, f"{x:g}"] for x in FORMAT_G],
        "dumps": [[v, json.dumps(v), json.dumps(v, indent=2)] for v in DUMPS],
        "json_errors": [[text, _json_error(text)] for text in JSON_ERRORS],
        "dumps_unicode": [[v, json.dumps(v, indent=2, ensure_ascii=False)] for v in DUMPS if v != "\ud800"],
        "ordered": [[text, json.dumps(json.loads(text)), _keys(json.loads(text))] for text in ORDERED],
        "compact": [[text, json.dumps(json.loads(text), separators=(",", ":"), ensure_ascii=False)] for text in ORDERED],
        "deepcopy": [[text, json.dumps(copy.deepcopy(json.loads(text)))] for text in ORDERED],
        "dict_ops": [_dict_ops(entries, steps) for entries, steps in DICT_OPS],
        "format03": [[n, f"{n:03d}"] for n in FORMAT_03],
        "min": [[keys, min(range(len(keys)), key=keys.__getitem__)] for keys in MIN],
        "strip": [[text, text.strip()] for text in STRIP],
        "int": [[text, _int(text)] for text in INT],
        "equal": [[a, b, a == b] for a, b in EQUAL],
        "tuple_repr": [[values, repr(tuple(values))] for values in TUPLE_REPR],
        "or": [[v, v or OR_FALLBACK] for v in TRUTHY],
        "get": [[GET_DICT, k, GET_DICT.get(k, "x") if isinstance(k, str) else "x"] for k in GET_KEYS],
        "splitlines": [[text, text.splitlines()] for text in SPLITLINES],
        "os_error": [
            [name, getattr(errno, name), os.strerror(getattr(errno, name)), path,
             str(OSError(getattr(errno, name), os.strerror(getattr(errno, name)), path))]
            for name in OS_ERRNOS for path in OS_PATHS
        ],
        "index": [[INDEX_ITEMS, i, _outcome(lambda i=i: INDEX_ITEMS[i])] for i in INDEX_AT],
        "int_of": [[v, _outcome(lambda v=v: int(v))] for v in INT_OF],
        "list_of": [[v, _outcome(lambda v=v: list(v))] for v in LIST_OF],
        "hashable": [[v, _outcome(lambda v=v: hash(v) and None)] for v in HASHABLE],
        "type_name": [[v, type(v).__name__] for v in TYPE_NAMES],
        "item": [[ITEM_DICT, k, _outcome(lambda k=k: ITEM_DICT[k])] for k in ITEM_KEYS],
        "int_text": [[text, _int_text(text)] for text in INT_TEXT],
        "is_digit": [[text, text.isdigit()] for text in DIGIT_STRINGS],
        "digit_code_points": _all_code_points(str.isdigit),
        "space_code_points": _all_code_points(lambda c: re.match(r"\s", c) is not None),
        "json_integer": [[text, isinstance(json.loads(text), int)] for text in JSON_NUMBERS],
        "by_code_point": sorted(CODE_POINT_STRINGS),
        **_tree_values(),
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
