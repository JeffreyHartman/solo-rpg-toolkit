"""Player edits on the character sheet: the `set_field` command (ADR 0005, ADR 0009).

A `set_field` command is `{"type": "set_field", "who", "field", "part", "value"}`. `who` is a
party member's name, and `field` is the key of one of its member field specs; or `who` is `"party"`,
and `field` is the key of a party field spec, such as the party gear or the coins. `part` names the
integer of a `group` field, or `value` or `max` of a `track` field; other types take no part.

A `list` field takes one of three shapes:
  {"op": "add", "value": {sub-field: value, ...}}   add a row; a missing cell gets the empty value of its type
  {"op": "remove", "row": key}                       remove the row whose key sub-field is `key`
  {"row": key, "cell": sub-field, "part"?, "value"}  change one cell; `part` is `value` or `max` of a track cell

The edit kind of the spec decides what the edit returns:
  free        one `field_edited` event, which the chat does not show
  correction  one "Player edit" mechanics card, with the old and the new value
  derived     nothing: the engine refuses the edit with `DerivedFieldError`
Both events carry `who`, `field`, `part`, `old` and `new`, so each edit is one event. A list edit
also carries `op` (`add`, `remove` or `set`), `row`, and `cell`; an added row has `old` None and a
removed row has `new` None.

A change of a member's name adds a `member_renamed` event, `{"type", "old", "new", "text"}`, after the edit
event, with the same text. The engine renames the light bearers on it, and a plugin that keeps member names
answers it with a trigger.
"""
from collections.abc import Sequence
from typing import Any

from .errors import DerivedFieldError, IllegalActionError
from .fields import FieldSpec, row_text
from .gear import PARTY
from .registry import Event

__all__ = ["FIELD_EDITED", "MEMBER_RENAMED", "PLAYER_EDIT", "SET_FIELD_OUTCOMES", "renames", "set_field"]

FIELD_EDITED = "field_edited"
MEMBER_RENAMED = "member_renamed"
PLAYER_EDIT = "Player edit"
SET_FIELD_OUTCOMES = [{"id": "edit", "label": PLAYER_EDIT, "tone": "mixed"}]
"""The one outcome of a correction card, which the engine registers under the card procedure `set_field`."""
TRACK_PARTS = ("value", "max")


def set_field(
    state: dict[str, Any],
    command: dict[str, Any],
    specs: Sequence[FieldSpec],
    party_specs: Sequence[FieldSpec] = (),
    raise_max: bool = False,
) -> list[Event]:
    """Apply one edit to a member with its member field `specs`, or to the party with `party_specs`.

    With `raise_max`, a track value above the track's max raises the max to that value, unless the ruleset
    calculates the max; without it, the edit is refused. The engine sets it for a player edit.
    """
    who = str(command.get("who") or "")
    if who == PARTY:
        subject, specs = state["party"], party_specs
    else:
        subject = next((m for m in state["party"]["members"] if m["name"] == who), None)
    if subject is None:
        raise IllegalActionError(f"no party member named '{who}'")
    key = command.get("field")
    spec = next((s for s in specs if s.key == key), None)
    if spec is None:
        raise IllegalActionError(f"{who} has no field '{key}'")
    if spec.edit == "derived":
        raise DerivedFieldError(f"{spec.label} is calculated by the ruleset; nobody edits it")
    part = command.get("part")
    value = command.get("value")
    if spec.type == "list":
        return _list_edit(who, subject, spec, command, raise_max)
    if spec.type == "group":
        old, new, label = _set_group(subject, spec, part, value)
    elif spec.type == "track":
        old, new, label = _set_track(subject, spec, part, value, raise_max)
    else:
        if part is not None:
            raise IllegalActionError(f"{spec.label} has no parts")
        old, new, label = subject.get(spec.key), _checked(spec, spec.label, value), spec.label
        if spec.key == "name" and who != PARTY:
            new = _new_name(state, who, new)
        subject[spec.key] = new
    data = {"who": who, "field": spec.key, "part": part, "old": old, "new": new}
    events = _edit_events(spec, data, f"{label} {_shown(old)} → {_shown(new)}", f"{label} is now {_shown(new)}")
    if spec.key == "name" and who != PARTY and old != new:
        events.append({"type": MEMBER_RENAMED, "old": old, "new": new, "text": events[0]["text"]})
    return events


def _edit_events(spec: FieldSpec, data: dict[str, Any], change: str, free_text: str) -> list[Event]:
    who = "Party" if data["who"] == PARTY else data["who"]
    if spec.edit == "free":
        return [{"type": FIELD_EDITED, **data, "text": f"{who}: {free_text}"}]
    return [{"type": "mechanics", "procedure": "set_field", "outcome": "edit", "dice": "", "rolls": [], "total": None,
             **data, "text": f"{PLAYER_EDIT}. {who}: {change}"}]


def renames(events: Sequence[Event]) -> list[tuple[str, str]]:
    """The `(old, new)` member names of the `member_renamed` events in `events`, in order."""
    return [(e["old"], e["new"]) for e in events if e["type"] == MEMBER_RENAMED]


def _list_edit(
    who: str, subject: dict[str, Any], spec: FieldSpec, command: dict[str, Any], raise_max: bool
) -> list[Event]:
    rows = subject.setdefault(spec.key, [])
    op = command.get("op") or "set"
    part = command.get("part")
    if op == "add":
        row = _new_row(spec, rows, command.get("value"))
        rows.append(row)
        old, new, cell, change = None, row, None, f"{spec.label} + {row_text(spec, row)}"
    elif op == "remove":
        old = _row(spec, rows, command.get("row"))
        rows.remove(old)
        new, cell, change = None, None, f"{spec.label} − {row_text(spec, old)}"
    elif op == "set":
        row = _row(spec, rows, command.get("row"))
        cell = command.get("cell")
        sub = spec.sub_field(cell)
        if sub is None:
            raise IllegalActionError(f"{spec.label} has no sub-field {cell!r}")
        label = f"{spec.label} {row[spec.row_key]} {sub.label}"
        if sub.type == "track":
            old, new, _ = _set_track(row, sub, part, command.get("value"), raise_max)
        else:
            if part is not None:
                raise IllegalActionError(f"{sub.label} has no parts")
            old, new = row.get(cell), _cell(sub, label, command.get("value"))
            if cell == spec.row_key:
                _unique(spec, [r for r in rows if r is not row], new)
            row[cell] = new
        change = f"{label} {_shown(old)} → {_shown(new)}"
    else:
        raise IllegalActionError(f"a list edit adds a row, removes a row, or changes a cell, not {op!r}")
    row_key = command.get("row") if op != "add" else new[spec.row_key]
    data = {"who": who, "field": spec.key, "op": op, "row": row_key, "cell": cell, "part": part, "old": old, "new": new}
    return _edit_events(spec, data, change, change)


def _row(spec: FieldSpec, rows: list[dict[str, Any]], key: Any) -> dict[str, Any]:
    row = next((r for r in rows if str(r.get(spec.row_key)) == str(key)), None)
    if row is None:
        raise IllegalActionError(f"{spec.label} has no row {key!r}")
    return row


def _new_row(spec: FieldSpec, rows: list[dict[str, Any]], value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise IllegalActionError(f"a new {spec.label} row is a set of cells, got {value!r}")
    unknown = [k for k in value if spec.sub_field(k) is None]
    if unknown:
        raise IllegalActionError(f"{spec.label} has no sub-field {', '.join(map(repr, unknown))}")
    row = {}
    for sub in spec.fields:
        label = f"{spec.label} {sub.label}"
        row[sub.key] = _empty(sub) if value.get(sub.key) is None else _cell(sub, label, value[sub.key])
    _unique(spec, rows, row[spec.row_key])
    return row


def _unique(spec: FieldSpec, others: list[dict[str, Any]], key: Any) -> None:
    if key == "":
        raise IllegalActionError(f"a {spec.label} row needs {spec.sub_field(spec.row_key).label}")
    if any(str(r.get(spec.row_key)) == str(key) for r in others):
        raise IllegalActionError(f"{spec.label} already has a row {key}")


def _cell(sub: FieldSpec, label: str, value: Any) -> Any:
    if sub.type != "track":
        checked = _checked(sub, label, value)
        return checked.strip() if isinstance(checked, str) else checked
    if not isinstance(value, dict) or set(value) != set(TRACK_PARTS):
        raise IllegalActionError(f"{label} is a value and a max, got {value!r}")
    number, top = _integer(label, value["value"]), _integer(label, value["max"])
    low = sub.min if sub.min is not None else 0
    if not low <= number <= top:
        raise IllegalActionError(f"{label} must be from {low} to {top}, got {number}")
    return {"value": number, "max": top}


def _empty(sub: FieldSpec) -> Any:
    if sub.type == "track":
        low = sub.min if sub.min is not None else 0
        return {"value": low, "max": low}
    if sub.type == "integer" and sub.default is not None:
        return sub.default
    return {"string": "", "integer": 0, "boolean": False, "choice": sub.choices[0] if sub.choices else ""}[sub.type]


def _new_name(state: dict[str, Any], who: str, value: str) -> str:
    name = value.strip()
    if not name:
        raise IllegalActionError("a party member needs a name")
    if name.lower() == PARTY:
        raise IllegalActionError(f"'{name}' names the whole party; a member needs another name")
    if name != who and any(m["name"] == name for m in state["party"]["members"]):
        raise IllegalActionError(f"the party already has a member named {name}")
    return name


def _set_group(subject: dict[str, Any], spec: FieldSpec, part: Any, value: Any) -> tuple[Any, Any, str]:
    parts = dict(spec.parts)
    if part not in parts:
        raise IllegalActionError(f"{spec.label} has no part {part!r}; its parts are {', '.join(parts)}")
    label = f"{spec.label} {parts[part]}"
    group = subject.setdefault(spec.key, {})
    old, new = group.get(part), _integer(label, value)
    group[part] = new
    return old, new, label


def _set_track(
    subject: dict[str, Any], spec: FieldSpec, part: Any, value: Any, raise_max: bool
) -> tuple[Any, Any, str]:
    if part not in TRACK_PARTS:
        raise IllegalActionError(f"a track edit sets its value or its max, not {part!r}")
    if part == "max" and spec.max_derived:
        raise DerivedFieldError(f"the maximum of {spec.label} is calculated by the ruleset; nobody edits it")
    track = subject.get(spec.key)
    if not isinstance(track, dict):
        raise IllegalActionError(f"{spec.label} is not set")
    number = _integer(spec.label, value)
    low = spec.min if spec.min is not None else 0
    if number < low:
        raise IllegalActionError(f"{spec.label} must be at least {low}, got {number}")
    old = dict(track)
    if part == "value":
        if number > track["max"] and raise_max and not spec.max_derived:
            track["max"] = number
        if number > track["max"]:
            raise IllegalActionError(f"{spec.label} must be at most {track['max']}, got {number}")
        track["value"] = number
    else:
        track["max"] = number
        track["value"] = min(track["value"], number)
    return old, dict(track), spec.label


def _checked(spec: FieldSpec, label: str, value: Any) -> Any:
    if spec.type == "integer":
        return _integer(label, value)
    if spec.type == "boolean":
        if not isinstance(value, bool):
            raise IllegalActionError(f"{label} is yes or no, got {value!r}")
        return value
    if spec.type == "choice":
        if value not in spec.choices:
            raise IllegalActionError(f"{label} must be one of {', '.join(spec.choices)}, got {value!r}")
        return value
    if not isinstance(value, str):
        raise IllegalActionError(f"{label} is text, got {value!r}")
    return value


def _integer(label: str, value: Any) -> int:
    if type(value) is int:
        return value
    if isinstance(value, str):
        try:
            return int(value.strip())
        except ValueError:
            pass
    raise IllegalActionError(f"{label} is a whole number, got {value!r}")


def _shown(value: Any) -> str:
    if isinstance(value, dict) and set(value) == set(TRACK_PARTS):
        return f"{value['value']}/{value['max']}"
    if isinstance(value, bool):
        return "yes" if value else "no"
    return "not set" if value is None or value == "" else str(value)
