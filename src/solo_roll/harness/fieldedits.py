"""Player edits on the character sheet: the `set_field` command (ADR 0005, ADR 0009).

A `set_field` command is `{"type": "set_field", "who", "field", "part", "value"}`. `who` is a
party member's name, and `field` is the key of one of its member field specs. `part` names the
integer of a `group` field, or `value` or `max` of a `track` field; other types take no part.

The edit kind of the spec decides what the edit returns:
  free        one `field_edited` event, which the chat does not show
  correction  one mechanics card from the source "Player edit", with the old and the new value
  derived     nothing: the engine refuses the edit with `DerivedFieldError`
Both events carry `who`, `field`, `part`, `old` and `new`, so each edit is one event.
"""
from collections.abc import Sequence
from typing import Any

from .errors import DerivedFieldError, IllegalActionError
from .fields import FieldSpec
from .registry import Event

__all__ = ["FIELD_EDITED", "PLAYER_EDIT", "SET_FIELD_OUTCOMES", "renames", "set_field"]

FIELD_EDITED = "field_edited"
PLAYER_EDIT = "Player edit"
SET_FIELD_OUTCOMES = [{"id": "edit", "label": PLAYER_EDIT, "tone": "mixed"}]
"""The one outcome of a correction card, which the engine registers under the card procedure `set_field`."""
TRACK_PARTS = ("value", "max")


def set_field(state: dict[str, Any], command: dict[str, Any], specs: Sequence[FieldSpec]) -> list[Event]:
    who = str(command.get("who") or "")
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
    if spec.type == "group":
        old, new, label = _set_group(subject, spec, part, value)
    elif spec.type == "track":
        old, new, label = _set_track(subject, spec, part, value)
    else:
        if part is not None:
            raise IllegalActionError(f"{spec.label} has no parts")
        old, new, label = subject.get(spec.key), _checked(spec, spec.label, value), spec.label
        if spec.key == "name":
            new = _new_name(state, who, new)
        subject[spec.key] = new
    data = {"who": who, "field": spec.key, "part": part, "old": old, "new": new}
    if spec.edit == "free":
        return [{"type": FIELD_EDITED, **data, "text": f"{who}: {label} is now {_shown(new)}"}]
    change = f"{who}: {label} {_shown(old)} → {_shown(new)}"
    return [{"type": "mechanics", "procedure": "set_field", "outcome": "edit", "dice": "", "rolls": [], "total": None,
             "source": PLAYER_EDIT, **data, "text": f"{PLAYER_EDIT}. {change}"}]


def renames(events: Sequence[Event]) -> list[tuple[str, str]]:
    """The `(old, new)` member names that the `set_field` events in `events` changed, in order."""
    return [
        (e["old"], e["new"]) for e in events
        if e.get("field") == "name" and e.get("part") is None
        and (e["type"] == FIELD_EDITED or e.get("source") == PLAYER_EDIT) and e["old"] != e["new"]
    ]


def _new_name(state: dict[str, Any], who: str, value: str) -> str:
    name = value.strip()
    if not name:
        raise IllegalActionError("a party member needs a name")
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


def _set_track(subject: dict[str, Any], spec: FieldSpec, part: Any, value: Any) -> tuple[Any, Any, str]:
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
