"""Print the values that the Agent SDK Referee tests check against, as Python computes them.

Run it from the repo root and save the output:
`uv run --extra harness python packages/server/test/data/sdk_values.py > packages/server/test/data/sdk-values.json`
"""
import json

import jsonschema
from claude_agent_sdk import _build_input_schema, tool

from solo_roll.harness.referee import sdk
from solo_roll.harness.referee.tools import ENGINE_TOOLS

CITATIONS = [
    {},
    {"ose.doors": {"section": "Doors", "book": "Adventures", "pages": "12"}},
    {
        "b.two": {"section": "Two", "book": "B", "pages": "3-4"},
        "10": {"section": "Ten", "book": "C", "pages": None},
        "a.one": {"section": "Ein é", "book": "A", "pages": "p5"},
    },
]

SCHEMA = {
    "type": "object",
    "properties": {
        "to": {"type": "string"},
        "n": {"type": "integer"},
        "tags": {"type": "array", "items": {"type": "string"}},
        "kind": {"enum": ["a", "b"]},
        "either": {"type": ["string", "null"]},
    },
    "required": ["to", "n"],
}

STRICT = {"type": "object", "properties": {"a": {"type": "string"}}, "additionalProperties": False}

VALIDATE = [
    [SCHEMA, {"to": "hall", "n": 1}],
    [SCHEMA, {"n": 1}],
    [SCHEMA, {}],
    [SCHEMA, {"to": 3, "n": 1}],
    [SCHEMA, {"to": "x", "n": 1.5}],
    [SCHEMA, {"to": "x", "n": True}],
    [SCHEMA, {"to": None, "n": "2"}],
    [SCHEMA, {"to": "x", "n": 1, "tags": ["a", 2]}],
    [SCHEMA, {"to": "x", "n": 1, "kind": "c"}],
    [SCHEMA, {"to": "x", "n": 1, "either": 4}],
    [SCHEMA, {"to": "x", "n": 1, "either": None}],
    [SCHEMA, []],
    [STRICT, {"a": "x", "b": 1}],
    [STRICT, {"b": 1, "c": 2}],
    [_build_input_schema(tool("t", "", {"text": str, "items": list[str]})(None)), {"text": ["x"], "items": "y"}],
    [_build_input_schema(tool("t", "", {"text": str})(None)), {"text": {"é": "it's"}}],
]


def _validation(schema, value):
    try:
        jsonschema.validate(instance=value, schema=schema)
    except jsonschema.ValidationError as e:
        return e.message
    return None


print(json.dumps({
    "base_prompt": sdk.BASE_PROMPT,
    "rules_prompt": sdk.RULES_PROMPT,
    "login_expired": sdk.LOGIN_EXPIRED,
    "login_expired_mid_turn": sdk.LOGIN_EXPIRED_MID_TURN,
    "wire_schemas": [[t.name, _build_input_schema(tool(t.name, t.description, t.input_schema)(None))] for t in ENGINE_TOOLS],
    "rule_index": [[list(c.items()), sdk.rule_index_prompt(c)] for c in CITATIONS],
    "validate": [[schema, value, _validation(schema, value)] for schema, value in VALIDATE],
    "content_text": [[c, sdk._content_text(c)] for c in ["plain", [{"text": "a"}, {"type": "image"}, "x", {"text": 2}], None, 7]],
}, indent=1))
