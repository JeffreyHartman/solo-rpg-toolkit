"""Print the message of `json.loads` for each text of `TEXTS`, or None where it loads, for `test/python-json.test.ts`.

Run it with Python 3.12, the version of the deleted Python harness, from the repo root and save the output. Another
version gives other messages:
`python3.12 packages/server/test/data/json_errors.py > packages/server/test/data/json-errors.json`
"""
import json

TEXTS = [
    "", " ", "\n\n", "{not json", "{", "{ ", "}", "[", "[1,]", "[1 2]", "[1,", '{"a" 1}', '{"a": }', '{"a": 1,}',
    '{"a": 1 "b": 2}', '{"a": 1}x', '{"a": 1}\n\n x', "nul", "tru", "-", "01", "1.", "1e", "-x", '"abc', '"a\\', '"a\\x"',
    '"\\u12"', '"\\u12G4"', '"\\ud800\\u12G4"', '"\\ud800\\uDC00"', '"a\tb"', '"a\nb"', "{'a': 1}", '{"a": [1, {"b": }]}',
    '{\n  "a": [\n    1,\n    2\n  ]\n  "b"\n}', '"é𝔄\\q"', '["é𝔄", x]', "NaN", "-Infinity", "[Infinity, NaN]", "nan",
    '{"a": 1}', "[]", "1 2", '{"a":1,,}', '[,1]', "﻿{}", '"\\u00"', "tr ue", "[1, 2,]", '{"a": tru}',
]



def message(text: str) -> str | None:
    try:
        json.loads(text)
    except json.JSONDecodeError as exc:
        return str(exc)
    return None


print(json.dumps([[text, message(text)] for text in TEXTS], indent=1))
